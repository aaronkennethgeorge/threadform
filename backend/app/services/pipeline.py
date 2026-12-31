"""The fusion pipeline stages shared by Inngest and the in-process runner.

Stages: analysing -> designing -> generating_artwork -> processing_3d -> uploading -> completed
Any failure marks the job ``failed`` with the failing stage and a safe message.
A job is marked ``completed`` only after the GLB exists, passed validation,
was uploaded and the garment row was created.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.context import AppContext
from app.engines.base import SketchInput, Usage
from app.engines.mock import MockEngine
from app.errors import PipelineError, ProviderError
from app.schemas import (
    ArtworkPlacement,
    ContributionNote,
    ContributorCredit,
    FusionDesign,
    GarmentBlueprint,
    PaletteColour,
    SketchAnalysis,
    SketchReference,
)
from app.services.blender import BlenderError, run_blender_artwork
from app.services.images import normalise_panel_image

logger = logging.getLogger("threadform.pipeline")

STAGE_PROGRESS = {
    "queued": 5,
    "analysing": 15,
    "designing": 40,
    "generating_artwork": 55,
    "processing_3d": 78,
    "uploading": 90,
    "completed": 100,
}
REQUIRED_PANELS = ("front", "back", "left_sleeve", "right_sleeve")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


async def _update(ctx: AppContext, job_id: str, **fields: Any) -> dict[str, Any]:
    fields.setdefault("updatedAt", now_iso())
    return await ctx.repo.update_job(job_id, fields)


async def _require_job(ctx: AppContext, job_id: str) -> dict[str, Any]:
    job = await ctx.repo.get_job(job_id)
    if job is None:
        raise PipelineError("queued", "Generation job not found.")
    return job


async def _record_usage(ctx: AppContext, job: dict[str, Any], usage: Usage) -> None:
    row = {
        "jobId": job["id"],
        "provider": usage.provider,
        "model": usage.model,
        "operation": usage.operation,
        "inputTokens": usage.input_tokens,
        "outputTokens": usage.output_tokens,
        "images": usage.images,
        "estimatedCostUsd": round(float(usage.estimated_cost_usd or 0), 6),
    }
    await ctx.repo.add_usage(row)
    current = float(job.get("estimatedCostUsd") or 0) + row["estimatedCostUsd"]
    job["estimatedCostUsd"] = round(current, 6)
    await ctx.repo.update_job(job["id"], {"estimatedCostUsd": job["estimatedCostUsd"], "updatedAt": now_iso()})


async def load_sketch_inputs(ctx: AppContext, ids: list[str]) -> list[SketchInput]:
    rows = await ctx.repo.get_sketches_by_ids(ids)
    by_id = {row["id"]: row for row in rows}
    missing = [sketch_id for sketch_id in ids if sketch_id not in by_id]
    if missing:
        raise PipelineError("analysing", "One or more selected sketches no longer exist.")
    inputs: list[SketchInput] = []
    for sketch_id in ids:
        row = by_id[sketch_id]
        image_path = row.get("imagePath")
        if not image_path:
            raise PipelineError("analysing", f"Sketch {row.get('title', sketch_id)} has no stored image.")
        try:
            image_bytes = await ctx.storage.get_bytes(image_path)
        except Exception as exc:  # noqa: BLE001
            raise PipelineError("analysing", f"Sketch image could not be read from storage: {exc}") from exc
        inputs.append(
            SketchInput(
                id=row["id"],
                title=row["title"],
                description=row.get("description") or "",
                category=row["category"],
                contributor_id=row["contributorId"],
                contributor_name=row.get("contributorName") or "Guest contributor",
                tags=list(row.get("tags") or []),
                image_bytes=image_bytes,
                mime_type=row.get("mimeType") or "image/jpeg",
            )
        )
    return inputs


async def _load_sketch_inputs(ctx: AppContext, job: dict[str, Any]) -> list[SketchInput]:
    ids: list[str] = list(job.get("inputSketchIds") or [])
    return await load_sketch_inputs(ctx, ids)


def _slug(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return slug or "colour"


# --------------------------------------------------------------------------- #
# Stage 1: analysing                                                            #
# --------------------------------------------------------------------------- #


async def stage_analyse(ctx: AppContext, job_id: str) -> dict[str, Any]:
    job = await _require_job(ctx, job_id)
    if job["status"] in ("completed", "failed"):
        return {"analyses": job.get("analyses") or []}

    await _update(
        ctx,
        job_id,
        status="analysing",
        stage="analysing",
        progress=STAGE_PROGRESS["analysing"],
        message="Reading each sketch: shapes, motifs, colours and details.",
        startedAt=job.get("startedAt") or now_iso(),
        error=None,
    )
    inputs = await _load_sketch_inputs(ctx, job)

    stored: dict[str, dict[str, Any]] = {}
    for raw in job.get("analyses") or []:
        if isinstance(raw, dict) and raw.get("sketch_id"):
            stored[raw["sketch_id"]] = raw
    analyses: list[SketchAnalysis] = []
    for sketch in inputs:
        if sketch.id in stored:
            try:
                analyses.append(SketchAnalysis.model_validate(stored[sketch.id]))
                continue
            except Exception:  # noqa: BLE001 - stale/invalid cached value: redo
                stored.pop(sketch.id, None)
        try:
            analysis, usage = await ctx.engine.analyse_sketch(sketch)
        except ProviderError as exc:
            raise PipelineError("analysing", exc.message) from exc
        analyses.append(analysis)
        usage.operation = "analyse_sketch"
        await _record_usage(ctx, job, usage)
        raw = analysis.model_dump()
        stored[sketch.id] = raw
        await ctx.repo.update_sketch(sketch.id, {"analysis": raw, "analysisMode": ctx.engine.mode})
        await ctx.repo.update_job(job_id, {"analyses": [stored[s.id] for s in inputs if s.id in stored], "updatedAt": now_iso()})

    payload = [analysis.model_dump() for analysis in analyses]
    await _update(ctx, job_id, analyses=payload, message=f"Read {len(analyses)} sketches.")
    return {"analyses": payload}


# --------------------------------------------------------------------------- #
# Stage 2: designing                                                            #
# --------------------------------------------------------------------------- #


def _default_placement(panel: str, blueprint_palette: list[PaletteColour], design: FusionDesign) -> ArtworkPlacement:
    where = {
        "front": "Centred chest graphic",
        "back": "Centred back print",
        "left_sleeve": "Outer sleeve band motif",
        "right_sleeve": "Outer sleeve motif near the cuff",
        "extra": "Trim band pattern",
    }[panel]
    motifs: list[str] = []
    for item in design.artwork_placements:
        motifs.extend(item.motifs)
    motifs = motifs[:3] or ["line", "fold", "frame"]
    return ArtworkPlacement(
        panel=panel,  # type: ignore[arg-type]
        placement=where,
        motifs=motifs,
        colours=[c.name for c in blueprint_palette[:2]],
        notes="Default placement derived from the overall design motifs.",
    )


def _sanitise_design(design: FusionDesign, inputs: list[SketchInput], analyses: list[SketchAnalysis]) -> FusionDesign:
    """The server enforces attribution ids and complete panel coverage."""
    sketch_by_id = {sketch.id: sketch for sketch in inputs}
    notes: dict[str, str] = {}
    for note in design.contribution_map:
        if note.sketch_id in sketch_by_id and note.sketch_id not in notes:
            notes[note.sketch_id] = note.contribution
    analysis_by_id = {analysis.sketch_id: analysis for analysis in analyses}
    for sketch in inputs:
        if sketch.id not in notes:
            analysis = analysis_by_id.get(sketch.id)
            hint = (analysis.patterns_motifs or analysis.shapes_objects or [sketch.category])[0] if analysis else sketch.category
            notes[sketch.id] = f"Contributed '{hint}'."
    contribution_map = [ContributionNote(sketch_id=s.id, contribution=notes[s.id]) for s in inputs]

    placements: dict[str, ArtworkPlacement] = {}
    for placement in design.artwork_placements:
        placements.setdefault(placement.panel, placement)
    for panel in REQUIRED_PANELS:
        if panel not in placements:
            placements[panel] = _default_placement(panel, design.colour_palette, design)
    ordered = [placements[panel] for panel in (*REQUIRED_PANELS, "extra") if panel in placements][:5]

    data = design.model_dump()
    data["contribution_map"] = [note.model_dump() for note in contribution_map]
    data["artwork_placements"] = [placement.model_dump() for placement in ordered]
    return FusionDesign.model_validate(data)


def build_blueprint(
    design: FusionDesign,
    inputs: list[SketchInput],
    *,
    mode: str,
    provider: str,
    model: str,
) -> GarmentBlueprint:
    notes = {note.sketch_id: note.contribution for note in design.contribution_map}
    references = [
        SketchReference(
            sketch_id=sketch.id,
            contributor_id=sketch.contributor_id,
            contributor_name=sketch.contributor_name,
            title=sketch.title,
            category=sketch.category,
            role=notes.get(sketch.id, "Contributed to the design."),
        )
        for sketch in inputs
    ]
    by_contributor: dict[str, dict[str, Any]] = {}
    for sketch in inputs:
        entry = by_contributor.setdefault(
            sketch.contributor_id,
            {"name": sketch.contributor_name, "titles": [], "role": notes.get(sketch.id, "")},
        )
        if sketch.title not in entry["titles"]:
            entry["titles"].append(sketch.title)
    contributors = [
        ContributorCredit(
            contributor_id=contributor_id,
            name=entry["name"],
            attribution=f"Original sketch contributor: {', '.join(entry['titles'])}. {entry['role']}".strip(),
        )
        for contributor_id, entry in by_contributor.items()
    ]
    return GarmentBlueprint(
        garment_name=design.name,
        garment_category=design.garment_category,
        template=design.template,
        style=design.style,
        colour_palette=design.colour_palette,
        fabric_recommendations=design.fabric_recommendations,
        design_description=design.design_description,
        construction_details=design.construction_details,
        artwork_placement=design.artwork_placements,
        sketch_references=references,
        contributors=contributors,
        garment_details=design.garment_details,
        tags=design.tags[:5],
        subtitle=design.subtitle,
        complementary_ideas=design.complementary_ideas,
        contrasting_elements=design.contrasting_elements,
        mode="live" if mode == "live" else "mock",
        provider=provider,
        model=model,
    )


async def stage_design(ctx: AppContext, job_id: str) -> dict[str, Any]:
    job = await _require_job(ctx, job_id)
    if job["status"] in ("completed", "failed"):
        return {"blueprint": job.get("blueprint")}
    if job.get("blueprint"):
        return {"blueprint": job["blueprint"]}

    await _update(
        ctx,
        job_id,
        status="designing",
        stage="designing",
        progress=STAGE_PROGRESS["designing"],
        message="Combining the readings into one intentional garment design.",
    )
    inputs = await _load_sketch_inputs(ctx, job)
    try:
        analyses = [SketchAnalysis.model_validate(item) for item in (job.get("analyses") or [])]
    except Exception as exc:  # noqa: BLE001
        raise PipelineError("designing", f"Stored sketch analyses are invalid: {exc}") from exc
    if len(analyses) != len(inputs):
        raise PipelineError("designing", "Sketch analyses are incomplete. Run the analysis stage first.")
    try:
        design, usage = await ctx.engine.design_fusion(inputs, analyses, job.get("prompt"))
    except ProviderError as exc:
        raise PipelineError("designing", exc.message) from exc
    usage.operation = "design_fusion"
    await _record_usage(ctx, job, usage)

    design = _sanitise_design(design, inputs, analyses)
    blueprint = build_blueprint(
        design,
        inputs,
        mode=ctx.engine.mode,
        provider=ctx.engine.provider,
        model=ctx.engine.text_model,
    )
    await _update(
        ctx,
        job_id,
        design=design.model_dump(),
        blueprint=blueprint.model_dump(),
        progress=STAGE_PROGRESS["designing"] + 5,
        message=f"Blueprint ready: {design.name} ({design.garment_category}).",
    )
    return {"blueprint": blueprint.model_dump()}


# --------------------------------------------------------------------------- #
# Stage 3: generating_artwork                                                   #
# --------------------------------------------------------------------------- #


async def stage_artwork(ctx: AppContext, job_id: str) -> dict[str, Any]:
    job = await _require_job(ctx, job_id)
    if job["status"] in ("completed", "failed"):
        return {"panels": job.get("artworkPanels") or []}
    if not job.get("blueprint"):
        raise PipelineError("generating_artwork", "The garment blueprint is missing.")
    blueprint = GarmentBlueprint.model_validate(job["blueprint"])

    await _update(
        ctx,
        job_id,
        status="generating_artwork",
        stage="generating_artwork",
        progress=STAGE_PROGRESS["generating_artwork"],
        message="Generating flat artwork for each garment panel.",
    )
    work_dir = ctx.settings.work_dir / job_id
    work_dir.mkdir(parents=True, exist_ok=True)
    inputs = await _load_sketch_inputs(ctx, job)

    placements = {placement.panel: placement for placement in blueprint.artwork_placement}
    panels = [panel for panel in (*REQUIRED_PANELS, "extra") if panel in placements]
    panels = panels[: ctx.settings.max_artwork_panels]
    done: set[str] = set(job.get("artworkPanels") or [])
    live_engine = ctx.engine.mode == "live"
    artwork_mode = job.get("artworkMode") or ("ai" if live_engine else "mock")
    fallback_reason = job.get("artworkFallbackReason")
    fallback_engine: MockEngine | None = None

    for index, panel in enumerate(panels):
        target = work_dir / f"{panel}.jpg"
        if panel in done and target.exists():
            continue
        placement = placements[panel]
        references = inputs[:3] if panel in ("front", "back") else inputs[:2]
        if fallback_engine is not None:
            # The image model is already known to be unavailable for this job;
            # do not spend more retries on the remaining panels.
            artwork = await fallback_engine.generate_panel(blueprint, placement, references)
            artwork.usage = Usage(
                provider="procedural-fallback",
                model="procedural-patterns",
                operation=f"generate_artwork:{panel}",
                images=0,
                estimated_cost_usd=0.0,
                extra={"reason": "previous_failure"},
            )
        else:
            try:
                artwork = await ctx.engine.generate_panel(blueprint, placement, references)
            except ProviderError as exc:
                if not (live_engine and ctx.settings.artwork_fallback == "procedural"):
                    raise PipelineError("generating_artwork", exc.message) from exc
                logger.warning(
                    "Gemini artwork failed for %s; using procedural fallback: %s", panel, exc.message
                )
                fallback_engine = MockEngine(ctx.settings)
                artwork = await fallback_engine.generate_panel(blueprint, placement, references)
                artwork.usage = Usage(
                    provider="procedural-fallback",
                    model="procedural-patterns",
                    operation=f"generate_artwork:{panel}",
                    images=0,
                    estimated_cost_usd=0.0,
                    extra={"reason": exc.code},
                )
                artwork_mode = "procedural"
                fallback_reason = exc.message[:300]
        artwork.usage.operation = f"generate_artwork:{panel}"
        await _record_usage(ctx, job, artwork.usage)
        try:
            # Pillow resizing is CPU work. Keep it off the event loop so /health
            # and job status polling stay responsive during long generations.
            jpeg_bytes, _ = await asyncio.to_thread(normalise_panel_image, artwork.data)
        except Exception as exc:  # noqa: BLE001
            raise PipelineError("generating_artwork", f"The {panel} artwork could not be prepared: {exc}") from exc
        target.write_bytes(jpeg_bytes)
        done.add(panel)
        await _update(
            ctx,
            job_id,
            artworkPanels=sorted(done),
            artworkMode=artwork_mode,
            artworkFallbackReason=fallback_reason,
            progress=STAGE_PROGRESS["generating_artwork"] + int(13 * (index + 1) / max(1, len(panels))),
            message=f"Generated {panel.replace('_', ' ')} artwork ({index + 1}/{len(panels)}).",
        )

    missing = [panel for panel in panels if panel not in done]
    if missing:
        raise PipelineError("generating_artwork", f"Artwork is missing for: {', '.join(missing)}.")
    await _update(
        ctx,
        job_id,
        artworkMode=artwork_mode,
        artworkFallbackReason=fallback_reason,
    )
    return {"panels": sorted(done), "artworkMode": artwork_mode}


# --------------------------------------------------------------------------- #
# Stage 4: processing_3d                                                        #
# --------------------------------------------------------------------------- #


async def stage_process_3d(ctx: AppContext, job_id: str) -> dict[str, Any]:
    job = await _require_job(ctx, job_id)
    if job["status"] in ("completed", "failed"):
        return {"metadata": None}
    if not job.get("blueprint"):
        raise PipelineError("processing_3d", "The garment blueprint is missing.")
    blueprint = GarmentBlueprint.model_validate(job["blueprint"])
    work_dir = ctx.settings.work_dir / job_id
    panels = {panel: work_dir / f"{panel}.jpg" for panel in (*REQUIRED_PANELS, "extra")}
    panels = {key: path for key, path in panels.items() if path.exists()}
    missing = [panel for panel in REQUIRED_PANELS if panel not in panels]
    if missing:
        raise PipelineError("processing_3d", f"Artwork is missing for: {', '.join(missing)}.")

    template = ctx.settings.templates_dir / f"{blueprint.template}.glb"
    if not template.exists():
        raise PipelineError(
            "processing_3d",
            f"3D template '{blueprint.template}.glb' is not installed. Run blender/build_templates.py to create the templates.",
        )

    await _update(
        ctx,
        job_id,
        status="processing_3d",
        stage="processing_3d",
        progress=STAGE_PROGRESS["processing_3d"],
        message=f"Applying artwork to the {blueprint.template} template in Blender.",
    )
    palette = blueprint.colour_palette
    primary = next((c.hex for c in palette if "base" in c.role.lower()), palette[0].hex)
    secondary = next((c.hex for c in palette if "trim" in c.role.lower()), palette[-1].hex)
    try:
        metadata = await run_blender_artwork(
            ctx.settings,
            template=template,
            panels=panels,
            primary_hex=primary,
            secondary_hex=secondary,
            name=blueprint.garment_name,
            work_dir=work_dir,
        )
    except BlenderError as exc:
        raise PipelineError("processing_3d", str(exc)) from exc

    # Snapshot the metadata in the job row (internal field for the upload stage).
    await ctx.repo.update_job(
        job_id,
        {"modelMetadata": metadata, "progress": STAGE_PROGRESS["processing_3d"] + 9, "message": "3D model built and validated.", "updatedAt": now_iso()},
    )
    return {"metadata": {k: v for k, v in metadata.items() if k not in ("glb", "preview")}}


# --------------------------------------------------------------------------- #
# Stage 5: uploading / completed                                                #
# --------------------------------------------------------------------------- #


async def stage_upload(ctx: AppContext, job_id: str) -> dict[str, Any]:
    job = await _require_job(ctx, job_id)
    if job["status"] == "completed" and job.get("garmentId"):
        return {"garmentId": job["garmentId"]}
    if job["status"] == "failed":
        return {"garmentId": job.get("garmentId")}
    blueprint = GarmentBlueprint.model_validate(job.get("blueprint") or {})
    work_dir = ctx.settings.work_dir / job_id
    glb_path = work_dir / "garment.glb"
    preview_path = work_dir / "preview.png"
    if not glb_path.exists() or not preview_path.exists():
        raise PipelineError("uploading", "The 3D output is missing. The 3D processing stage must succeed first.")

    await _update(
        ctx,
        job_id,
        status="uploading",
        stage="uploading",
        progress=STAGE_PROGRESS["uploading"],
        message="Uploading the model, preview and artwork, and saving the garment.",
    )

    garment_id = job.get("garmentId") or str(uuid.uuid4())
    metadata = job.get("modelMetadata") or {}
    uploaded_paths: list[str] = []

    try:
        artwork_urls: dict[str, str] = {}
        for panel in ("front", "back", "left_sleeve", "right_sleeve", "extra"):
            file_path = work_dir / f"{panel}.jpg"
            if file_path.exists():
                object_path = f"garments/{garment_id}/artwork/{panel}.jpg"
                artwork_urls[panel] = await ctx.storage.put_bytes(
                    object_path, file_path.read_bytes(), "image/jpeg"
                )
                uploaded_paths.append(object_path)
        model_path = f"garments/{garment_id}/model.glb"
        model_url = await ctx.storage.put_bytes(
            model_path, glb_path.read_bytes(), "model/gltf-binary"
        )
        uploaded_paths.append(model_path)
        preview_obj_path = f"garments/{garment_id}/preview.png"
        preview_url = await ctx.storage.put_bytes(
            preview_obj_path, preview_path.read_bytes(), "image/png"
        )
        uploaded_paths.append(preview_obj_path)
    except Exception as exc:  # noqa: BLE001
        await _delete_files(ctx, uploaded_paths)
        raise PipelineError("uploading", f"Storage upload failed: {exc}") from exc

    # Palette -> frontend colour options.
    palette_options = []
    seen_slugs: set[str] = set()
    for colour in blueprint.colour_palette:
        slug = _slug(colour.name)
        if slug in seen_slugs:
            slug = f"{slug}-{len(seen_slugs)}"
        seen_slugs.add(slug)
        palette_options.append({"id": slug, "name": colour.name, "hex": colour.hex, "role": colour.role})
    base_colour = next((c for c in palette_options if "base" in str(c.get("role", "")).lower()), palette_options[0])

    materials = [
        {
            "part": fabric.material,
            "composition": fabric.composition,
            "finish": fabric.finish,
            "note": fabric.rationale,
        }
        for fabric in blueprint.fabric_recommendations
    ]
    materials.append(
        {
            "part": "3D model",
            "composition": f"{blueprint.template} template, stylised preview mesh",
            "finish": "Artwork applied as flat texture maps",
            "note": "Template-based visualisation, not a manufacturing-ready garment.",
        }
    )

    contributors = [
        {
            "contributorId": reference.contributor_id,
            "sketchId": reference.sketch_id,
            "attribution": f"{reference.contributor_name} — {reference.role}",
        }
        for reference in blueprint.sketch_references
    ]
    contributing_ids: list[str] = []
    for reference in blueprint.sketch_references:
        if reference.sketch_id not in contributing_ids:
            contributing_ids.append(reference.sketch_id)

    year = str(datetime.now(timezone.utc).year)
    garment = {
        "id": garment_id,
        "jobId": job_id,
        "name": blueprint.garment_name,
        "category": blueprint.garment_category,
        "style": blueprint.style,
        "subtitle": blueprint.subtitle,
        "designDescription": blueprint.design_description,
        "blueprint": blueprint.model_dump(),
        "palette": palette_options,
        "defaultColourId": base_colour["id"],
        "materials": materials,
        "artwork": artwork_urls,
        "template": blueprint.template,
        "modelPath": f"garments/{garment_id}/model.glb",
        "modelUrl": model_url,
        "previewImageUrl": preview_url,
        "conceptImageUrl": preview_url,
        "modelIsSample": False,
        "generationMode": "mock" if blueprint.mode == "mock" else "ai",
        "artworkMode": (
            "mock"
            if blueprint.mode == "mock"
            else ("procedural" if job.get("artworkMode") == "procedural" else "ai")
        ),
        "contributingSketchIds": contributing_ids,
        "year": year,
        "status": "concept",
        "tags": blueprint.tags,
        "createdAt": now_iso(),
        "modelMetadata": metadata,
    }

    try:
        existing = await ctx.repo.get_garment(garment_id)
        if existing is None:
            await ctx.repo.create_garment(garment, contributors)
    except Exception as exc:  # noqa: BLE001
        await _delete_files(ctx, uploaded_paths)
        raise PipelineError("uploading", "The garment record could not be saved. Try again.") from exc

    await _update(
        ctx,
        job_id,
        status="completed",
        stage="completed",
        progress=STAGE_PROGRESS["completed"],
        garmentId=garment_id,
        completedAt=now_iso(),
        error=None,
        message=f"'{blueprint.garment_name}' is ready in the design library.",
    )
    _remove_work_dir(ctx, job_id)
    return {"garmentId": garment_id}


# --------------------------------------------------------------------------- #
# Orchestration                                                                 #
# --------------------------------------------------------------------------- #


async def _delete_files(ctx: AppContext, paths: list[str]) -> None:
    """Best-effort cleanup of uploaded objects after a failed write."""
    for path in paths:
        try:
            await ctx.storage.delete_bytes(path)
        except Exception:  # noqa: BLE001 - cleanup must not hide the original error
            logger.warning("Could not remove orphaned storage object %s", path)


def _remove_work_dir(ctx: AppContext, job_id: str) -> None:
    """Remove the temporary local work folder for a finished job."""
    import shutil

    work_dir = ctx.settings.work_dir / job_id
    try:
        shutil.rmtree(work_dir, ignore_errors=True)
    except Exception:  # noqa: BLE001
        logger.warning("Could not remove temporary work folder for job %s", job_id)


async def fail_job(ctx: AppContext, job_id: str, stage: str, message: str) -> None:
    safe = " ".join(str(message).split())[:500] or "Generation failed."
    logger.error("Job %s failed at %s: %s", job_id, stage, safe)
    try:
        await _update(
            ctx,
            job_id,
            status="failed",
            stage=stage,
            error=safe,
            message=f"Generation failed during {stage.replace('_', ' ')}. {safe}",
            completedAt=now_iso(),
        )
    except Exception:  # noqa: BLE001 - never mask the original failure
        logger.exception("Could not mark job %s as failed", job_id)


async def run_fusion_job(ctx: AppContext, job_id: str) -> dict[str, Any] | None:
    """In-process runner used when Inngest is not configured (mock/dev prototype).

    A process-wide slot limits heavy jobs. Each Blender render can use about 1 GB,
    so uncontrolled parallel jobs can get the process killed for low memory
    (which looks like "Backend unavailable" to every visitor). Waiting jobs keep
    their queued status and start when a slot is free.
    """
    if ctx.generation_slots.locked():
        logger.info("job_queued job_id=%s waiting_for_free_slot=true", job_id)
    async with ctx.generation_slots:
        stage = "analysing"
        try:
            await stage_analyse(ctx, job_id)
            stage = "designing"
            await stage_design(ctx, job_id)
            stage = "generating_artwork"
            await stage_artwork(ctx, job_id)
            stage = "processing_3d"
            await stage_process_3d(ctx, job_id)
            stage = "uploading"
            await stage_upload(ctx, job_id)
        except PipelineError as exc:
            await fail_job(ctx, job_id, exc.stage, exc.message)
        except Exception:  # noqa: BLE001 - unexpected errors must still fail the job honestly
            # Full detail stays in the server log. The job row and API response
            # get a safe message so internal paths or provider details do not leak.
            logger.exception("Unexpected failure in job %s at stage %s", job_id, stage)
            await fail_job(ctx, job_id, stage, "An unexpected server error interrupted this job. Try again.")
        finally:
            _remove_work_dir(ctx, job_id)
        return await ctx.repo.get_job(job_id)


async def run_sketch_analysis(
    ctx: AppContext, sketch_id: str, job_id: str, *, raise_on_error: bool = True
) -> dict[str, Any] | None:
    """Vision analysis for a single uploaded sketch (queued by POST /sketches)."""
    try:
        job = await _require_job(ctx, job_id)
        row = await ctx.repo.get_sketch(sketch_id)
        if row is None:
            raise PipelineError("analysing", "Sketch not found.")
        await _update(
            ctx,
            job_id,
            status="analysing",
            stage="analysing",
            progress=30,
            message="Reading the sketch.",
            startedAt=job.get("startedAt") or now_iso(),
            error=None,
        )
        try:
            image_bytes = await ctx.storage.get_bytes(row["imagePath"])
        except Exception as exc:  # noqa: BLE001
            raise PipelineError("analysing", f"Sketch image could not be read from storage: {exc}") from exc
        sketch = SketchInput(
            id=row["id"],
            title=row["title"],
            description=row.get("description") or "",
            category=row["category"],
            contributor_id=row["contributorId"],
            contributor_name=row.get("contributorName") or "Guest contributor",
            tags=list(row.get("tags") or []),
            image_bytes=image_bytes,
            mime_type=row.get("mimeType") or "image/jpeg",
        )
        try:
            analysis, usage = await ctx.engine.analyse_sketch(sketch)
        except ProviderError as exc:
            raise PipelineError("analysing", exc.message) from exc
        usage.operation = "analyse_sketch"
        await _record_usage(ctx, job, usage)
        raw = analysis.model_dump()
        await ctx.repo.update_sketch(sketch_id, {"analysis": raw, "analysisMode": ctx.engine.mode})
        await _update(
            ctx,
            job_id,
            status="completed",
            stage="completed",
            progress=STAGE_PROGRESS["completed"],
            message=f"Sketch analysed ({ctx.engine.mode} mode).",
            analyses=[raw],
            completedAt=now_iso(),
            error=None,
        )
    except PipelineError as exc:
        await fail_job(ctx, job_id, exc.stage, exc.message)
        if raise_on_error:
            raise
    except Exception:  # noqa: BLE001
        logger.exception("Unexpected failure in sketch analysis job %s", job_id)
        await fail_job(ctx, job_id, "analysing", "An unexpected server error interrupted this job. Try again.")
        if raise_on_error:
            raise
    return await ctx.repo.get_job(job_id)


def idempotency_key(sketch_ids: list[str], prompt: str | None, actor_key: str) -> str:
    normalized = json.dumps(
        {"sketches": sorted(sketch_ids), "prompt": " ".join((prompt or "").lower().split()), "actor": actor_key},
        sort_keys=True,
    )
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()
