# THREADFORM

**Where imagination becomes wearable.**

THREADFORM is an experimental, collaborative AI fashion platform, kept deliberately as a **prototype**.
People upload hand-drawn garment sketches. A backend reads them, combines 3–5 sketches into one fashion
design, paints flat panel artwork, applies it to a UV-mapped 3D garment template in Blender, and the
existing Next.js / React Three Fiber studio shows the GLB.

> **Prototype status and honesty rules**
> - The backend runs in **mock mode** by default (no paid API calls). Mock output is stored and shown as
>   **mock**, never as AI-generated.
> - The backend runs in **live AI mode** only when `GEMINI_API_KEY` is set (or `AI_MODE=live`).
> - In live mode Gemini reads each sketch and designs the garment. If the Gemini image model is not available
>   (for example, free-tier quota 0), panel artwork falls back to local procedural textures and the result is
>   labelled **"AI design · procedural artwork"**, never "AI-generated artwork". Set `ARTWORK_FALLBACK=fail` to
>   disable this fallback.
> - A job is marked `completed` only after artwork, Blender GLB, validation, upload and database writes
>   all succeed. Any failure marks the job `failed` and stores the stage and error.
> - 3D output is a **template-based stylised preview** (T-shirt, hoodie, jacket), not a manufacturing-ready garment.
> - Sample sketches, sample concepts and the sample GLB remain hand-made sample content and are labelled as such.

---

## 1. Repository layout

```text
threadform/
├── app/ components/ hooks/ lib/ public/ scripts/   # existing Next.js 16 frontend (design unchanged)
├── docs/screenshots/                               # frontend screenshots
├── docs/backend-preview/                           # backend preview + real browser run screenshots
├── backend/                                        # FastAPI + Gemini + Supabase + Inngest + Blender service
│   ├── app/                                        # config, auth, storage, repositories, engines, services, api, workflows
│   ├── blender/                                    # build_templates.py, apply_artwork.py
│   ├── assets/templates/                           # UV-mapped tshirt / hoodie / jacket GLB templates (built by Blender)
│   ├── assets/seed/                                # seed sketches, stills and sample GLB (copies of public assets)
│   ├── supabase/migrations/0001_init.sql           # tables, indexes, RLS, storage buckets
│   ├── tests/                                      # pytest suite (API, pipeline, Gemini engine, GLB, full Blender run)
│   ├── requirements.txt / requirements-dev.txt / pytest.ini / .env.example
│   └── README.md                                   # backend guide
└── next.config.ts / package.json / .env.example / .gitignore
```

---

## 2. Technology stack

Frontend (unchanged): Next.js 16 (App Router), React 19, TypeScript strict, Tailwind CSS v4,
React Three Fiber / three.js / drei, Zustand, lucide-react.

Backend (fixed stack): Python 3.12, FastAPI, **Google Gemini API via the official `google-genai` SDK**,
Supabase (PostgreSQL, Auth, Storage), Inngest, Blender Python API (Blender 4.x headless).

---

## 3. Run the complete application locally

### 3.1 Backend (mock mode works with no keys)

```bash
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt   # tests only need the second file
cp .env.example .env                                      # optional; defaults are fine for mock mode

# Blender 4.x is required for GLB generation. Point BLENDER_BIN at it if it is not on PATH.
BLENDER_BIN=blender .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000
```

- Local data (SQLite, uploaded media, generated GLB/preview/artwork) is written to `backend/.local/`.
- `GET http://localhost:8000/health` and `GET http://localhost:8000/api/v1/meta` report the active mode,
  database, storage and limits.
- Seed data (6 contributors, 12 sketches, 3 sample garments) is created automatically on first start.

For live AI: set `GEMINI_API_KEY` in `backend/.env` (and `AI_MODE=live` if you want startup to fail without it).

For Supabase: run `backend/supabase/migrations/0001_init.sql` in the Supabase SQL editor, then set
`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (server only) and run `python -m app.seed` once.
The backend then uses Postgres, Storage and Supabase Auth token verification instead of the local fallback.

For Inngest: set `INNGEST_EVENT_KEY` + `INNGEST_SIGNING_KEY` (cloud) or `INNGEST_DEV=true` with
`npx inngest-cli@latest dev`, and point Inngest at `http://localhost:8000/api/inngest`. Without Inngest the
same pipeline runs as an in-process background task.

### 3.2 Frontend

```bash
# from the repository root
npm install
echo 'NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1' > .env.local
npm run build && npm run start        # http://localhost:3000
```

- With `NEXT_PUBLIC_API_BASE_URL` set, the site reads/writes the FastAPI backend. All pages that use live
  data render per request.
- Without it, the frontend is the original frontend-only prototype (sample data, browser mock upload,
  and a disabled fusion panel that says no backend is connected).
- Open `/studio` and use the **Fusion studio** panel below the viewer: pick 3–5 sketches (or shuffle),
  optionally add a direction, press **Start fusion**, watch the stages, then **Open in the 3D studio**.

### 3.3 Tests

```bash
cd backend
.venv/bin/python -m pytest -q                 # add THREADFORM_TEST_BLENDER=/path/to/blender to run the real Blender test
cd ..
npm run typecheck && npm run build
```

---

## 4. Environment variables

Frontend (see `.env.example`): only `NEXT_PUBLIC_API_BASE_URL` (base URL of `/api/v1`, empty = frontend-only)
and optional `NEXT_PUBLIC_MODEL_BASE_URL` are read. No secrets are ever placed in `NEXT_PUBLIC_*`.

Backend (full annotated list in `backend/.env.example`):

| Group | Variables |
| --- | --- |
| Server | `ENVIRONMENT`, `PUBLIC_BASE_URL`, `CORS_ORIGINS` |
| AI mode | `AI_MODE` (`auto` / `mock` / `live`), `IMAGE_PROVIDER` (`gemini`) |
| Gemini | `GEMINI_API_KEY` (server only), `GEMINI_TEXT_MODEL`, `GEMINI_FALLBACK_TEXT_MODEL`, `GEMINI_IMAGE_MODEL`, `GEMINI_MAX_RETRIES`, `GEMINI_TIMEOUT_SECONDS`, `GEMINI_THINKING_LEVEL`, `ARTWORK_FALLBACK` (`procedural` or `fail`) |
| Supabase | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET_SKETCHES`, `SUPABASE_STORAGE_BUCKET_GARMENTS` |
| Auth | `REQUIRE_AUTH` |
| Inngest | `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `INNGEST_DEV` |
| Local fallback | `LOCAL_DATA_DIR` |
| Limits | `UPLOAD_MAX_BYTES` (5 MB), `MIN_SKETCHES_PER_FUSION` (3), `MAX_SKETCHES_PER_FUSION` (5), `MAX_ARTWORK_PANELS` (5), `MAX_ACTIVE_JOBS_PER_USER` (1), `MAX_FUSIONS_PER_HOUR` (6), `MAX_UPLOADS_PER_HOUR` (30), `FUSION_DEDUPE_MINUTES` (30) |
| Cost estimate | `GEMINI_TEXT_INPUT_USD_PER_MTOK`, `GEMINI_TEXT_OUTPUT_USD_PER_MTOK`, `GEMINI_IMAGE_USD_PER_IMAGE` (0 = no estimate) |
| Blender | `BLENDER_BIN`, `BLENDER_TIMEOUT_SECONDS` |

---

## 5. Backend architecture

```text
POST /sketches ──► validate image (type, 5 MB, Pillow decode) ──► storage ──► sketches row
                                                                  └─► job sketch-analysis (queued)
POST /fusions  ──► validate 3–5 sketch ids, limits, duplicate check ──► fusion_jobs + fusion_job_sketches
                                                                  └─► event threadform/fusion.requested
Inngest function / in-process runner: run_fusion_job
  queued → analysing → designing → generating_artwork → processing_3d → uploading → completed | failed
```

| Stage | Module | What happens |
| --- | --- | --- |
| analysing | `app/engines/{gemini,mock}.py` | Each sketch is read into a validated `SketchAnalysis` (shapes, motifs, colours, elements, applications, details, uncertain elements, confidence); sketch id and contributor id preserved. |
| designing | `app/services/pipeline.py` + engine | A reasoning call combines readings and optional prompt into a validated `GarmentBlueprint` (name, category, style, palette, fabrics, description, construction, placement, sketch references, contributors, template). Sanitised afterwards so attributions always match real sketches/contributors. |
| generating_artwork | engine | Up to 5 flat panel textures (front, back, left sleeve, right sleeve, trim/extra) generated from the blueprint; normalised to JPEG sizes suitable for texture mapping. |
| processing_3d | `app/services/blender.py`, `blender/apply_artwork.py` | Headless Blender loads the UV-mapped template (tshirt / hoodie / jacket), applies artwork to named panel materials, renders a preview PNG, exports GLB + metadata JSON. GLB bytes are parsed and validated in Python. |
| uploading | `app/storage.py`, repositories | Model, preview and artwork are stored; the `garments` row (not sample) and contributor links are written; `fusion_jobs.garment_id` is set. |
| completed | pipeline | Only now is the job completed. Any exception calls `fail_job` with the stage and error; no garment is created. |

- Progress (stage, %, message), errors, blueprint, analyses, mode and estimated cost are saved and returned by `GET /jobs/:id`.
- Engines are behind `app/engines/base.py`; `GEMINI_API_KEY` selects `GeminiEngine`, otherwise `MockEngine`.
  Gemini calls use the official SDK with JSON Schema structured output (`response_json_schema`), validated again
  by Pydantic, and `response_modalities=["IMAGE"]` for image output, with retries, a fallback text model and
  validation. If the image model is unavailable, `ARTWORK_FALLBACK=procedural` draws panel textures locally and
  labels the garment `artworkMode: procedural`; `fail` stops the job with the provider error instead.
- AI usage (tokens, images) is recorded in `ai_usage`; cost is an estimate only and is 0 unless unit prices are set.

### Security and limits

- API keys and the Supabase service-role key exist only on the server (`backend/.env`); the frontend bundle has none.
- Uploads: 5 MB, PNG/JPG/WEBP, decoded with Pillow, re-encoded; server validates again.
- 3–5 sketches per fusion, max 5 artwork panels, per-visitor hourly upload/fusion limits, one active job at a time,
  duplicate-fusion prevention (same visitor + same sketches + prompt within `FUSION_DEDUPE_MINUTES` returns the existing job).
- AI output is validated with Pydantic; failures raise clean API errors (`{ "code", "message" }`).
- Auth: `REQUIRE_AUTH=false` lets anonymous visitors contribute with an `X-Guest-Id` header. With `REQUIRE_AUTH=true`,
  writes need a Supabase Auth bearer token and are actor-scoped. The frontend has no sign-in UI yet.

---

## 6. Database migration

`backend/supabase/migrations/0001_init.sql` creates:

- `profiles`, `sketches`, `fusion_jobs`, `fusion_job_sketches`, `garments`, `garment_contributors`, `votes`, `ai_usage`
- indexes, an `updated_at` trigger
- Row Level Security: public read of published sketches/garments/contributors, owners can read their own jobs,
  no client inserts/updates on jobs, garments or usage (server-side service role only)
- Storage buckets `sketches` and `garments`

There were no existing Supabase tables or migrations in the project before this.

---

## 7. API endpoints (`/api/v1`)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/meta` | Mode (`live`/`mock`), provider, models, database, storage, Inngest flag, limits |
| GET | `/sketches?category=&query=&limit=&offset=` | List sketches |
| GET | `/sketches/:id` | One sketch (404 if missing) |
| POST | `/sketches` (multipart: `file`, `category`, `title?`, `description?`, `contributorName?`) | Validate + store sketch, queue vision analysis. 201 `{ sketch, job, mode }` |
| GET | `/contributors` | Contributors with sketch counts |
| GET | `/garments` | Public garments (samples + completed generated ones) |
| GET | `/garments/:id` | One garment |
| POST | `/fusions` `{ sketchIds, prompt? }` | Start fusion job. 202 job; 400/404 validation; 409 duplicate; 429 limits |
| GET | `/jobs/:id` | Job status, stage, progress, message, error, analyses, blueprint, mode, estimated cost, garment id |
| POST | `/sketches/:id/votes` `{ voterKey }` | Toggle a like; returns new count |
| GET | `/votes?voterKey=` | Liked sketch ids for a voter key |
| GET | `/health` | Liveness + mode |
| POST/GET | `/api/inngest` | Inngest serve endpoint (`threadform/fusion.requested`, `threadform/sketch.uploaded`) |

Additionally `GET /media/<path>` serves local media in local-storage mode.

---

## 8. Frontend integration (existing design preserved)

| File | Change |
| --- | --- |
| `lib/types.ts` | Backend job stages, blueprint/analysis/meta types, garment `generationMode`, preview, template, artwork |
| `lib/api.ts` | `X-Guest-Id`, `getBackendMeta()`, `toggleSketchVote()`, honest upload result (`mock` / persisted), real routes |
| `lib/constants.ts` | Upload limit aligned to 5 MB |
| `components/viewer/FusionPanel.tsx` (new) | Sketch picker (3–5, shuffle), optional prompt, start fusion, live stage progress, error, completion card that opens the garment in the studio; disabled with a notice when no backend is configured |
| `components/viewer/StudioClient.tsx`, `GarmentInfo.tsx`, `TransformationTimeline.tsx` | Mount fusion panel; labels derived from `generationMode` ("AI generated" / "Mock pipeline · no AI" / "Sample copy"); template-preview disclaimer; connected copy |
| `components/upload/SketchUploader.tsx` | 5 MB copy, real upload result ("Stored on the server", job id/status/mode), frontend-only vs backend notices |
| `components/gallery/GalleryGrid.tsx` | Likes also sent to backend votes |
| `components/home/{Hero,FeaturedCreations,HowItWorks,SketchToGarment,FinalCta}.tsx`, `app/page.tsx` | Dynamic counts, mode/status badges, honest conditional copy |
| `app/{explore,studio,submit,technology,about}/page.tsx`, `components/layout/{Navbar,Footer}.tsx` | Conditional notices; data pages render per request |
| `lib/integration.ts` | Route table updated (`/meta`, votes, fusion panel usage) |
| `next.config.ts` | Allow backend `/media` images (local IP allowed only when the configured backend is local/private) |

Frontend-only mock behaviour remains available when `NEXT_PUBLIC_API_BASE_URL` is empty, and is labelled as such.

---

## 9. Tests and verification (actual results)

| Check | Result |
| --- | --- |
| Backend `pytest -q` (API, limits, dedupe, uploads, pipeline, failure handling, fake-Gemini engine, GLB validation, full workflow with real headless Blender) | **33 passed** |
| Real Gemini live pipeline (free-tier key, local backend and public tunnel): 3 sketch uploads → Gemini vision sketch analysis → fusion with prompt → validated `Urban Botanical Hooded Jacket` blueprint (`mode: live`, provider `gemini`, model `gemini-3.5-flash-lite`) → procedural artwork fallback (image model returned `429` quota 0) → Blender GLB 242,856 bytes → download HTTP 200 with `glTF` magic | passes |
| Public tunnel fusion (`threadform-csyrcz.freebuff.site` origin): job completed, GLB and preview images served from the tunnel, `generationMode: ai`, `artworkMode: procedural` | passes |
| `npx tsc --noEmit` | passes |
| `NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1 npm run build` | passes (dynamic `/`, `/explore`, `/studio`) |
| Browser run (headless Chromium, mock backend + Blender): studio fusion panel → job completed → "Open in the 3D studio" → generated hoodie GLB loaded (HTTP 200) and rendered in the existing R3F viewer with "MOCK PIPELINE · NO AI" badges; no console errors | passes — screenshots in `docs/backend-preview/studio-generated-garment.png`, `submit-stored.png` |
| Browser upload via `/submit` → stored sketch, queued job → analysis job completed with a labelled mock reading | passes — `docs/backend-preview/submit-stored.png` |

The four sketch templates render previews in 35–40 s each on the test machine (CPU Cycles, 720×900, 24 samples).

---

## 10. Known limits and blockers

- **Gemini image generation is not verified with a real image.** The test key has free-tier quota 0 for every
  image model (`429 RESOURCE_EXHAUSTED`, `limit: 0`). The real Gemini text/vision/structured-design path is verified.
  Live runs still complete through `ARTWORK_FALLBACK=procedural` and are labelled "AI design · procedural artwork".
  Enable image-model quota (billing) or set `ARTWORK_FALLBACK=fail` to test AI artwork exclusively.
- **Supabase and Inngest were not exercised** against real services; the local SQLite + local media adapter and
  in-process runner were used instead.
- **Blender** must be installed (4.x). The prototype environment used a non-durable Blender 4.5 wrapper path, so
  `BLENDER_BIN` must point at a real binary in any other environment.
- **Cost rates** default to 0; set the `GEMINI_*_USD_*` variables from your Gemini pricing tier for estimates.
- **No auth UI** in the frontend yet; with `REQUIRE_AUTH=true` only bearer-equipped callers can write.
- **No GPU**: Blender renders on CPU, so a fusion job takes roughly 40–190 s in the test environment depending on template and load.
- 3D output is a stylised template preview (tshirt/hoodie/jacket), not a sewing pattern, and not manufacturing-ready.
- Blender templates have no normal/roughness maps; artwork panels are JPEG base-colour textures only.
- The full project source is published at https://github.com/aaronkennethgeorge/threadform (frontend, backend
  modules, Blender scripts and templates, Supabase migration, tests, seed assets and docs). The seed assets and
  templates are binaries built by the scripts in `scripts/` and `backend/blender/`.

---

## 11. Source repository and hosted site

- Source: https://github.com/aaronkennethgeorge/threadform (complete project)
- Hosted frontend: https://threadform-csyrcz.freebuff.site (preview: https://threadform-csyrcz-preview.freebuff.site).
  It is connected to the live FastAPI backend (Gemini in live mode) through a temporary Cloudflare tunnel.
  The tunnel and backend run only while the workspace is alive. For permanent use, follow `docs/backend-hosting.md`.
  Config files are in `backend/deploy/` (env template, systemd unit, Caddyfile).

`.gitignore` excludes `node_modules`, `.next`, `backend/.venv`, `backend/.local`, caches and `.env` files, so none of
them are in the repository.
