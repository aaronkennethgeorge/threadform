# THREADFORM

**Where imagination becomes wearable.**

THREADFORM is an experimental, collaborative AI fashion prototype. Hand-drawn garment sketches are read by a
FastAPI backend, fused (3–5 sketches) into one design, turned into flat panel artwork, applied to a UV-mapped 3D
template in Blender, and shown in the existing Next.js / React Three Fiber studio.

- Hosted frontend: https://threadform-csyrcz.freebuff.site (frontend-only; the Python + Blender backend cannot run
  on static hosting, so sketch fusion is off on the public site and says so)
- Source: this repository (complete project)

## What is in this repository (140 files)

- `app/`, `components/`, `hooks/`, `lib/` — Next.js 16 frontend; new `components/viewer/FusionPanel.tsx`, updated
  `lib/api.ts`, `types.ts`, studio, upload, gallery and home sections
- `backend/app/` — FastAPI routes, config, auth, storage, repositories (SQLite + Supabase), engines (Gemini via
  `google-genai`, mock), services (upload validation, Blender, pipeline), Inngest workflows
- `backend/blender/` — `build_templates.py`, `apply_artwork.py`
- `backend/assets/` — tshirt / hoodie / jacket GLB templates, seed sketches, stills, sample GLB
- `backend/supabase/migrations/0001_init.sql` — tables, indexes, RLS, storage buckets
- `backend/tests/` — 28 pytest tests | `backend/requirements*.txt`, `pytest.ini`, `.env.example`, `README.md`
- `public/` — images and sample-garment.glb | `scripts/` — asset builders | `docs/` — screenshots and previews
- `next.config.ts`, `package.json`, `package-lock.json`, `.env.example`, `.gitignore`

Not included: `node_modules`, `.next`, `backend/.venv`, `backend/.local`, `.env` files.

## Honesty rules

- Backend default is **mock mode** (no paid calls); mock output is labelled **mock**, never AI.
- Live AI needs `GEMINI_API_KEY`. A job is `completed` only after artwork, GLB, upload and database writes succeed.
- 3D output is a stylised template preview, not a manufacturing-ready garment.

## Run locally

```bash
cd backend && python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt && cp .env.example .env
BLENDER_BIN=blender .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

npm install
echo 'NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1' > .env.local
npm run build && npm run start     # http://localhost:3000
```

See `backend/README.md` and `backend/.env.example` for the backend details.
