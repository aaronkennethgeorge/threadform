# THREADFORM backend

FastAPI service for THREADFORM. It accepts sketch uploads, analyses them, fuses 3–5 sketches into one garment
design, generates flat panel artwork, applies it to a UV-mapped garment template with Blender, stores the result
and reports progress. It is a **prototype**: 3D output is a stylised template preview, not manufacturing-ready.

## Planes of operation

| Mode | Trigger | Behaviour |
| --- | --- | --- |
| Mock (default) | no `GEMINI_API_KEY` (or `AI_MODE=mock`) | Full workflow locally, **no paid API calls**; readings/artwork are deterministic mock rules and labelled `mock`. Blender still builds a real GLB. |
| Live | `GEMINI_API_KEY` set (or `AI_MODE=live`) | Gemini vision/reasoning with structured JSON output, plus Gemini image generation for panel artwork. If the image model is unavailable, `ARTWORK_FALLBACK=procedural` (default) uses local procedural textures and labels the garment `artworkMode: procedural` ("AI design · procedural artwork"); `ARTWORK_FALLBACK=fail` stops the job instead. |
| Storage | `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` set | Supabase Postgres, Storage and Auth token verification. Otherwise SQLite + local media in `backend/.local/`. |
| Queue | `INNGEST_EVENT_KEY`/`INNGEST_SIGNING_KEY` or `INNGEST_DEV=true` | Inngest functions. Otherwise an in-process background task runner. |

The mode is reported by `GET /api/v1/meta` and embedded in job/garment records and the frontend labels.

## Quick start

```bash
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
cp .env.example .env
BLENDER_BIN=blender .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```

- Health: `GET /health` · Mode and limits: `GET /api/v1/meta`
- Local state: `backend/.local/` (SQLite file, work folder, media). Seed data loads automatically.

## Tests

```bash
.venv/bin/python -m pytest -q
# real Blender test (takes ~40 s):
THREADFORM_TEST_BLENDER=/path/to/blender .venv/bin/python -m pytest -q
```

The pytest suite covers API validation, upload checks, 3–5 sketch rule, limits, duplicate prevention, pipeline
stages, failure handling (job never completed when GLB fails), Gemini engine request/validation/retry/fallback
logic with a fake client, GLB validation and the full workflow with real headless Blender.

## Layout

```text
app/
  config.py            Settings from environment (.env supported)
  schemas.py           Pydantic models: SketchAnalysis, FusionDesign, GarmentBlueprint, stage enums
  auth.py              Optional Supabase bearer auth, X-Guest-Id guest identity, REQUIRE_AUTH
  storage.py           LocalStorage / SupabaseStorage
  seed_data.py, seed.py  Deterministic seed data; `python -m app.seed` pushes it to Supabase
  context.py, errors.py, serializers.py
  api/routes.py        /api/v1 endpoints (see root README)
  engines/             base.py protocol · gemini.py (google-genai) · mock.py · prompts.py
  services/            images.py (validation) · blender.py (subprocess + GLB validation) · pipeline.py · dispatch.py
  repositories/        base.py filters · local.py (SQLite) · supabase.py (PostgREST)
  workflows/           inngest_app.py (threadform/fusion.requested, threadform/sketch.uploaded)
blender/
  build_templates.py   Builds UV-mapped tshirt / hoodie / jacket templates → assets/templates/*.glb
  apply_artwork.py     Applies panel textures, renders preview, exports GLB + metadata (non-zero exit on failure)
assets/
  templates/           tshirt.glb, hoodie.glb, jacket.glb
  seed/                seed sketches, stills and sample-garment.glb
supabase/migrations/0001_init.sql   Tables, indexes, RLS policies, storage buckets
tests/                 pytest suite
```

## Pipeline

`queued → analysing → designing → generating_artwork → processing_3d → uploading → completed | failed`

- Each stage persists `stage`, `progress`, `message` and timestamps on the job.
- Any exception calls `fail_job`: status `failed` with stage and error. No garment is published and the job is
  never marked completed.
- Artwork panels: `front`, `back`, `left_sleeve`, `right_sleeve`, `extra` (trim). Materials on the templates use
  the same names so Blender can map each generated texture to the right region.
- Blueprint attributions are sanitised against the real sketch/contributor records.

## Rebuilding the GLB templates

```bash
BLENDER_BIN --background --factory-startup --python blender/build_templates.py -- --out-dir assets/templates
```

Templates are original procedural meshes (no external assets), with UV maps and materials `FrontPanel`,
`BackPanel`, `LeftSleeve`, `RightSleeve`, `Trim`, `BaseFabric`.

## Database

Run `supabase/migrations/0001_init.sql` in the Supabase SQL editor. Tables: `profiles`, `sketches`, `fusion_jobs`,
`fusion_job_sketches`, `garments`, `garment_contributors`, `votes`, `ai_usage`. RLS allows public reads of
published content and owners to read their own jobs; clients cannot write jobs, garments or usage. Storage buckets
`sketches` and `garments` are created by the migration.

## Hosting

The current free deployment runs on **blitz.cloud Free** (Docker + HTTPS, no card):
`https://threadform-api.threadfor.prod.page`. It builds `backend/Dockerfile` from the GitHub repo and keeps
SQLite, sketches and GLBs on the persistent `/data` volume.

- `Dockerfile` — Python 3.12 slim + headless Blender 4.5.9, port 8080, `VOLUME /data`
- `.dockerignore` — keeps `.env`, `.venv`, local data and tests out of the image
- App env: `LOCAL_DATA_DIR=/data`, `BLENDER_BIN=/opt/blender/blender`,
  `PREVIEW_RENDER_SAMPLES=8`, `PREVIEW_RENDER_WIDTH=480`, `PREVIEW_RENDER_HEIGHT=600`,
  `PUBLIC_BASE_URL=https://threadform-api.threadfor.prod.page`, plus `GEMINI_API_KEY` stored only on blitz.cloud
- To deploy: point a blitz.cloud app at GitHub `aaronkennethgeorge/threadform`, branch `main`, folder `backend`,
  Dockerfile `Dockerfile`, memory `512Mi`, volume `/data`. Full steps and free-plan limits (sleep after 30 min,
  no nightly backups, no custom domain) are in `../docs/backend-hosting.md`.

To run this backend on your own public HTTPS server with Python and Blender instead, follow
`../docs/backend-hosting.md` (or `docs/backend-hosting.md` in the repository root). Ready-made config files are
in `deploy/`:

- `deploy/threadform-api.env.example` — server environment template (copy to `/etc/threadform/threadform-api.env`)
- `deploy/threadform-api.service` — systemd unit (uvicorn, 1 worker, localhost only)
- `deploy/Caddyfile` — HTTPS reverse proxy (Caddy 2)

## Environment

See `.env.example` for every variable with comments. Never commit `.env`. The service-role key and Gemini key are
server-side only.

## Verification status

- Verified locally: mock pipeline, SQLite/local storage, in-process runner, upload validation, limits, dedupe,
  real headless Blender template build/artwork/GLB export, browser end-to-end fusion and viewer load.
- Verified against the real Gemini API (December 2026): sketch vision analysis, prompt-guided structured garment
design (`SketchAnalysis` and `FusionDesign` JSON Schema), retries, fallback model, and a full fusion job through
Blender to a downloadable GLB. Default text model: `gemini-3.5-flash-lite`, fallback `gemini-4-hydrogen`.
- Not verified with a real AI image: the test key has free-tier quota 0 for every Gemini image model. Live jobs
therefore used the procedural artwork fallback and were labelled `artworkMode: procedural`.
- Not verified against real services: Supabase repository/migration/RLS/storage, Inngest cloud and dev server.
