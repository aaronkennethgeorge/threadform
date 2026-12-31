"""Dispatch background work: Inngest when configured, in-process task otherwise."""

from __future__ import annotations

import asyncio
import logging

from app.context import AppContext

logger = logging.getLogger("threadform.dispatch")
_background_tasks: set[asyncio.Task] = set()


def pending_background_tasks() -> int:
    """Number of in-process background tasks that have not finished yet."""
    return len(_background_tasks)


def _spawn(coro, *, label: str = "background") -> None:
    task = asyncio.create_task(coro)
    _background_tasks.add(task)

    def _done(finished: asyncio.Task) -> None:
        _background_tasks.discard(finished)
        exc = finished.exception() if not finished.cancelled() else None
        if exc is not None:
            logger.error("Background task failed (%s): %s", label, type(exc).__name__)
            logger.debug("Background task failure detail", exc_info=exc)

    task.add_done_callback(_done)


async def dispatch_fusion_job(ctx: AppContext, job_id: str) -> str:
    """Start the fusion pipeline. Returns 'inngest' or 'in-process'."""
    if ctx.settings.inngest_enabled:
        try:
            import inngest

            from app.workflows.inngest_app import inngest_client

            await inngest_client.send(inngest.Event(name="threadform/fusion.requested", data={"jobId": job_id}))
            return "inngest"
        except Exception:  # noqa: BLE001 - fall back to the local runner, keep the job alive
            logger.exception("Could not send the Inngest event for job %s; using the in-process runner", job_id)

    from app.services.pipeline import run_fusion_job

    _spawn(run_fusion_job(ctx, job_id), label="fusion")
    return "in-process"


async def dispatch_session_blend(ctx: AppContext, code: str) -> str:
    """Start the collaborative AI collage harmonisation task."""
    from app.services.collaboration import run_session_blend

    _spawn(run_session_blend(ctx, code), label="session_blend")
    return "in-process"


async def dispatch_sketch_analysis(ctx: AppContext, sketch_id: str, job_id: str) -> str:
    if ctx.settings.inngest_enabled:
        try:
            import inngest

            from app.workflows.inngest_app import inngest_client

            await inngest_client.send(
                inngest.Event(name="threadform/sketch.uploaded", data={"sketchId": sketch_id, "jobId": job_id})
            )
            return "inngest"
        except Exception:  # noqa: BLE001
            logger.exception("Could not send the Inngest sketch event; using the in-process runner")

    from app.services.pipeline import run_sketch_analysis

    async def _limited() -> None:
        async with ctx.analysis_slots:
            await run_sketch_analysis(ctx, sketch_id, job_id, raise_on_error=False)

    _spawn(_limited(), label="sketch_analysis")
    return "in-process"
