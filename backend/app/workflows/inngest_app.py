"""Inngest workflow definitions for the THREADFORM generation pipeline."""

from __future__ import annotations

import functools
import logging

import inngest

from app.config import get_settings
from app.context import get_context
from app.services.pipeline import (
    fail_job,
    run_sketch_analysis,
    stage_analyse,
    stage_artwork,
    stage_design,
    stage_process_3d,
    stage_upload,
)

logger = logging.getLogger("threadform.inngest")

_settings = get_settings()

inngest_client = inngest.Inngest(
    app_id="threadform",
    event_key=_settings.inngest_event_key or None,
    signing_key=_settings.inngest_signing_key or None,
    is_production=_settings.environment == "production" and not _settings.inngest_dev,
    logger=logging.getLogger("inngest"),
)


@inngest_client.create_function(
    fn_id="threadform-fusion",
    name="THREADFORM fusion pipeline",
    trigger=inngest.TriggerEvent(event="threadform/fusion.requested"),
    retries=1,
    concurrency=[inngest.Concurrency(limit=2)],
)
async def fusion_pipeline(ctx: inngest.Context) -> dict[str, object]:
    """Runs the generation stages as durable steps.

    Each stage saves its own progress. On failure the job row is marked
    ``failed`` with the failing stage before the error is re-raised so Inngest
    records the failed run too.
    """
    job_id = str(ctx.event.data["jobId"])
    app_ctx = get_context()
    current_stage = "analysing"
    try:
        await ctx.step.run("analysing", functools.partial(stage_analyse, app_ctx, job_id))
        current_stage = "designing"
        await ctx.step.run("designing", functools.partial(stage_design, app_ctx, job_id))
        current_stage = "generating_artwork"
        await ctx.step.run("generating_artwork", functools.partial(stage_artwork, app_ctx, job_id))
        current_stage = "processing_3d"
        await ctx.step.run("processing_3d", functools.partial(stage_process_3d, app_ctx, job_id))
        current_stage = "uploading"
        await ctx.step.run("uploading", functools.partial(stage_upload, app_ctx, job_id))
    except Exception as exc:  # noqa: BLE001 - store failure, then fail the run
        await fail_job(app_ctx, job_id, getattr(exc, "stage", current_stage), str(exc))
        raise
    job = await app_ctx.repo.get_job(job_id)
    return {"jobId": job_id, "status": (job or {}).get("status", "completed")}


@inngest_client.create_function(
    fn_id="threadform-sketch-analysis",
    name="THREADFORM sketch vision analysis",
    trigger=inngest.TriggerEvent(event="threadform/sketch.uploaded"),
    retries=1,
)
async def sketch_analysis(ctx: inngest.Context) -> dict[str, object]:
    sketch_id = str(ctx.event.data["sketchId"])
    job_id = str(ctx.event.data["jobId"])
    app_ctx = get_context()

    async def _analyse() -> None:
        await run_sketch_analysis(app_ctx, sketch_id, job_id, raise_on_error=False)

    await ctx.step.run("analyse-sketch", _analyse)
    job = await app_ctx.repo.get_job(job_id)
    return {"jobId": job_id, "status": (job or {}).get("status", "completed")}


FUNCTIONS = [fusion_pipeline, sketch_analysis]
