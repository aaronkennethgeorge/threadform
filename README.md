# THREADFORM

**Where imagination becomes wearable.**

THREADFORM is an experimental, collaborative AI fashion platform kept as a **prototype**. People upload hand-drawn
garment sketches. A FastAPI backend reads them, combines 3–5 sketches into one fashion design, paints flat panel
artwork, applies it to a UV-mapped 3D garment template in Blender, and the existing Next.js / React Three Fiber
studio shows the GLB.

## Honesty rules

- Backend default is **mock mode** (no paid API calls). Mock output is stored and shown as **mock**, never as AI.
- **Live AI mode** requires `GEMINI_API_KEY` (or `AI_MODE=live`).
- A job is marked `completed` only after artwork, Blender GLB, validation, upload and database writes all succeed.
  Any failure marks the job `failed` and stores the stage and error. No garment is published on failure.
- 3D output is a **template-based stylised preview** (tshirt / hoodie / jacket), not a manufacturing-ready garment.
- Sample sketches, sample concepts and the sample GLB remain hand-made sample content and stay labelled.

## Stack

- Frontend (existing, design unchanged): Next.js 16 App Router, React 19, TypeScript strict, Tailwind CSS v4,
  React Three Fiber / three.js / drei, Zustand.
- Backend: Python 3.12, FastAPI, Google Gemini API via the official `google-genai` SDK, Supabase
  (PostgreSQL, Auth, Storage), Inngest, Blender 4.x Python API.

## Repository snapshot

This GitHub copy currently contains the project README, environment templates, Python requirements, the Next image
configuration and the `.gitignore`. The full working tree (existing frontend, backend modules, Blender scripts,
Supabase migration, tests, GLB and image assets) is in the development workspace; from there:

```bash
git remote add origin https://github.com/aaronkennethgeorge/threadform.git
git add -A && git commit -m "THREADFORM prototype" && git push -u origin main
```

## Run locally

```bash
cd backend && python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt && cp .env.example .env
BLENDER_BIN=blender .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8000

npm install
echo 'NEXT_PUBLIC_API_BASE_URL=http://localhost:8000/api/v1' > .env.local
npm run build && npm run start          # http://localhost:3000
```

Open `/studio` and use the **Fusion studio** panel: pick 3–5 sketches, optional direction, **Start fusion**, then
**Open in the 3D studio**. Without `NEXT_PUBLIC_API_BASE_URL` the site stays in frontend-only mode.
