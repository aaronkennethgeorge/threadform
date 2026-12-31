# Hosting the THREADFORM backend on a server

This guide puts the FastAPI backend (Python, Gemini, Blender) on a public HTTPS server.
Then the hosted website can call it, and sketch fusion works on the live site.

The current prototype runs on **blitz.cloud Free** (no card, no end date). The next section describes that
setup. Sections 1–14 below describe an alternative: your own VPS with systemd and Caddy.

## Current deployment: blitz.cloud Free

```text
Visitor's browser
   │  https://threadform-csyrcz.freebuff.site  (Freebuff-hosted Next.js site)
   │  API calls: https://threadform-api.threadfor.prod.page/api/v1/...
   ▼
blitz.cloud Free app (Docker, HTTPS)  ──►  uvicorn 0.0.0.0:8080 (FastAPI, 1 worker)
   │  persistent volume /data (SQLite, sketches, media, GLB files)
   ├─► Gemini API (live text/vision; image model quota is 0, so procedural fallback is used)
   └─► headless Blender 4.5.9 (builds the GLB with low-memory preview settings)
```

- Backend URL: `https://threadform-api.threadfor.prod.page`
- Frontend URL: `https://threadform-csyrcz.freebuff.site` (preview: `https://threadform-csyrcz-preview.freebuff.site`)
- Source: GitHub `aaronkennethgeorge/threadform`, branch `main`, folder `backend`, Dockerfile `Dockerfile`.
- `backend/Dockerfile` uses `python:3.12-slim-bookworm`, installs headless Blender 4.5.9, exposes port 8080,
  and declares the persistent volume `/data`. `backend/.dockerignore` keeps `.env`, `.venv` and local data out of
  the image.

### App settings

| Setting | Value | Notes |
| --- | --- | --- |
| Memory | `512Mi` | Free plan reserved pool; gives a 1.5 GB memory ceiling and 1 CPU ceiling. Higher sizes do not fit the free plan. |
| Volume | `/data` | Reserved 1 GB; the free plan includes 10 GB storage. Holds SQLite, sketches and generated GLBs. |
| Port | `8080` | The Dockerfile starts uvicorn on `${PORT:-8080}`, one worker. |
| Plan | Free | No payment card and no end date. 5 apps, 300 build minutes/month. |

### Environment variables (set in the blitz.cloud app, not in the repo)

```text
ENVIRONMENT=development
AI_MODE=auto
PUBLIC_BASE_URL=https://threadform-api.threadfor.prod.page
CORS_ORIGINS=https://threadform-csyrcz.freebuff.site,https://threadform-csyrcz-preview.freebuff.site
LOCAL_DATA_DIR=/data
BLENDER_BIN=/opt/blender/blender
PREVIEW_RENDER_SAMPLES=8
PREVIEW_RENDER_WIDTH=480
PREVIEW_RENDER_HEIGHT=600
GEMINI_API_KEY=<server-side secret; never commit it or put it in the frontend>
```

The preview render settings keep Blender under the 1.5 GB ceiling. Measured peak at the old defaults (24 samples,
720×900) was 1256 MB; with 8 samples at 480×600 it was 969 MB. Local defaults in the code stay at 24 samples and
720×900 for larger machines; `backend/blender/apply_artwork.py` reads the overrides.

### Frontend build value

The live site is built with:

```text
NEXT_PUBLIC_API_BASE_URL=https://threadform-api.threadfor.prod.page/api/v1
```

It must be present at build time and redeployed when it changes (see section 7). Do not commit a real server URL
as the default; the repo default stays empty.

### Verified on blitz.cloud (22 December 2026)

- Public `/health` and `/api/v1/meta`: HTTP 200, `mode: live`, provider `gemini`, text model
  `gemini-3.5-flash-lite`, SQLite + local media.
- Public fusion test through the browser origin: 3 sketch uploads succeeded, Gemini analysis ran live, fusion job
  completed in about 45 seconds, GLB downloaded (266,260 bytes, valid `glTF`), preview PNG 480×600.
- Restart persistence test: after an app restart, `/health` returned 200, the same job was still `completed`, and
  the same GLB URL returned 200 with 266,260 bytes.
- The live site was rebuilt with the new backend URL; `/`, `/studio`, `/explore`, `/submit`, `/about` and
  `/technology` returned 200, the client bundle contains the new API URL, and CORS preflight from the live site
  origin returned 200. No old tunnel URL remains.

### Free-plan limits to know

- **Sleep (root cause of the intermittent "Backend unavailable" banner):** an app sleeps after 30 minutes
  with no browser visit. A browser visit wakes it; the first request waits while it starts (a measured wake on
  31 December 2026 took about 10-15 seconds; blitz.cloud reports a median of about 25 seconds and some wakes
  over a minute). Programs, API clients, webhooks, health polls and uptime-monitor pings do **not** wake it, and
  pings must not be used to keep it awake. While asleep the gate answers HTTP 503 with no CORS headers, so a
  cross-origin `fetch` only sees a network error. The frontend therefore treats a failed online health probe as
  "possibly asleep", opens a hidden browser document request to `/health`, and polls `/health` with bounded
  backoff (about 75 seconds). The banner reads "Backend temporarily unavailable · reconnecting…", offers a
  "Wake server" link that opens the health page in a new tab, and switches back to "Backend connected" by
  itself without a page refresh. A long single-page session still ages out after 30 minutes because API calls
  do not count as visits; the next probe or API call wakes the app again. For a backend that never sleeps, use
  blitz.cloud Pro or the VPS setup below.
- **7-day pause:** an app nobody visits for 7 days is paused until someone clicks start in the dashboard.
- **No nightly backups on Free:** `/data` survives restarts in normal operation, but there are no automatic file
  backups. Copy the SQLite file and `media/` from `/data` before risky changes.
- **No custom domain on Free:** the app uses the provided `*.prod.page` address and free apps show a blitz.cloud
  bar. A custom domain needs Pro unless bought through their Domains page.
- **Image quota:** the test Gemini key has free-tier quota 0 for image models, so garments use procedural artwork
  and are labelled `AI design · procedural artwork`. This is not a hosting problem.

---

## Alternative: your own server

```text
Visitor's browser
   │  https://threadform-csyrcz.freebuff.site  (hosted Next.js site)
   │  API calls: https://api.example.com/api/v1/...
   ▼
Caddy (ports 80/443, HTTPS certificate)  ──►  uvicorn 127.0.0.1:8000 (FastAPI, 1 worker)
                                                   │
                                                   ├─► Gemini API (optional; mock mode without a key)
                                                   ├─► Blender 4.x (headless, builds the GLB)
                                                   └─► Supabase (optional) or SQLite + backend/.local
```

- The public site is static hosting. It cannot run Python or Blender. The backend runs on your own server
  (a small Linux VPS is enough for a prototype).
- The browser talks to the backend directly. The backend must use **HTTPS**, because the site uses HTTPS and
  browsers block HTTP calls from HTTPS pages.
- The setup below uses **systemd** to keep the API running and **Caddy** for HTTPS. An nginx example is also given.

## 0. What you need

- A Linux server (Ubuntu 24.04 LTS is used in the examples) with a public IP address.
  - Suggested minimum: 2 vCPU, 2 GB RAM, 10 GB disk. Blender renders on the CPU and one fusion job takes about
    40–190 seconds. A faster CPU shortens this.
  - Ports 22 (SSH), 80 and 443 open in the firewall / cloud security group.
- A domain or subdomain for the API, for example `api.example.com`. Point its DNS A (and AAAA if you use IPv6)
  record at the server IP.
- Optional: a Gemini API key from https://aistudio.google.com/apikey (live AI mode).
- Optional: a Supabase project with the migration applied (Postgres, Storage, Auth).
- No key is required to start. Without `GEMINI_API_KEY` the backend runs in **mock mode** and labels its output
  `mock`. Blender still builds a real GLB.

The example uses `api.example.com`. Replace it with your real domain in every step.

---

## 1. Prepare the server

```bash
sudo apt update
sudo apt install -y python3 python3-venv python3-pip git curl xz-utils ca-certificates \
  libxi6 libxrender1 libxxf86vm1 libxfixes3 libxkbcommon0 libsm6 libgl1 libegl1 libgomp1
```

The second group of packages contains the libraries that headless Blender needs on a server without a desktop.

Check that Python 3.12 is available: `python3 --version`. (Python 3.11 or newer is fine.)

## 2. Install Blender 4.x

Do not rely on the Blender version in the distribution packages; it is often older than 4.x.
Download the official Linux x64 build from https://www.blender.org/download/lts/ and unpack it to `/opt/blender`.

Example (replace the file name with the current 4.x LTS build from that page):

```bash
cd /tmp
curl -fLO https://download.blender.org/release/Blender4.5/blender-4.5.1-linux-x64.tar.xz
sudo mkdir -p /opt/blender
sudo tar -xJf blender-4.5.1-linux-x64.tar.xz -C /opt/blender --strip-components=1
/opt/blender/blender --version
```

The last command must print `Blender 4.x`. If it complains about missing libraries, install them with `apt`
(for example `libxkbcommon0`, `libsm6`, `libgl1`). The backend only needs headless mode:
`blender --background --python script.py`.

`BLENDER_BIN` in the env file points at `/opt/blender/blender`.

## 3. Install the backend code

```bash
sudo useradd --system --home-dir /opt/threadform --create-home --shell /usr/sbin/nologin threadform
sudo git clone https://github.com/aaronkennethgeorge/threadform.git /opt/threadform
# or copy the project folder to /opt/threadform yourself

cd /opt/threadform/backend
sudo -u threadform python3 -m venv .venv
sudo -u threadform .venv/bin/pip install --upgrade pip
sudo -u threadform .venv/bin/pip install -r requirements.txt
```

`requirements-dev.txt` is only for tests; it is not needed on the server.

## 4. Configure the backend

The config template is `backend/deploy/threadform-api.env.example`. Copy it to `/etc/threadform/` and edit it.

```bash
sudo install -d -m 750 /etc/threadform
sudo cp /opt/threadform/backend/deploy/threadform-api.env.example /etc/threadform/threadform-api.env
sudo chmod 600 /etc/threadform/threadform-api.env
sudo nano /etc/threadform/threadform-api.env
```

Values you must change:

| Variable | Example value | Why |
| --- | --- | --- |
| `PUBLIC_BASE_URL` | `https://api.example.com` | Public HTTPS URL of the API, no trailing slash. Used in media URLs. |
| `CORS_ORIGINS` | `https://threadform-csyrcz.freebuff.site,https://threadform-csyrcz-preview.freebuff.site` | Browser origins allowed to call the API. Add any other frontend domain. No trailing slash. |
| `BLENDER_BIN` | `/opt/blender/blender` | Path to Blender 4.x from step 2. |
| `GEMINI_API_KEY` | `...` | Leave empty for mock mode. Set it for live AI. Server-side only; never put it in the frontend. |
| `GEMINI_TEXT_MODEL` | `gemini-3.5-flash-lite` | Primary text/vision model for sketch analysis and garment design. `GEMINI_FALLBACK_TEXT_MODEL` (`gemini-4-hydrogen`) is tried once if the primary fails after retries. |
| `ARTWORK_FALLBACK` | `procedural` | When the Gemini image model fails (for example free-tier quota 0), panel artwork uses local procedural textures and the garment is labelled "AI design · procedural artwork". Set `fail` to stop the job instead. |
| `AI_MODE` | `auto` | `auto`: live when the key is set, mock otherwise. `live`: startup fails without the key. `mock`: never call paid APIs. |
| `ENVIRONMENT` | `development` | Change to `production` **only** when Supabase is configured. In `production` the app refuses to start without `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. |

Optional: Supabase (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`), auth (`REQUIRE_AUTH`), Inngest
(`INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`), limits and cost estimates. See `backend/.env.example` for the full
list. The env file holds secrets: never commit it, and keep it readable only by root.

Create the data folder (SQLite database, uploaded sketches, generated GLBs):

```bash
sudo install -d -o threadform -g threadform -m 750 /opt/threadform/backend/.local
```

## 5. Run the API with systemd

```bash
sudo cp /opt/threadform/backend/deploy/threadform-api.service /etc/systemd/system/threadform-api.service
sudo systemctl daemon-reload
sudo systemctl enable --now threadform-api
sudo systemctl status threadform-api --no-pager
```

Check it on the server:

```bash
curl -s http://127.0.0.1:8000/health
curl -s http://127.0.0.1:8000/api/v1/meta
```

`/health` returns `"status":"ok"`, the active `mode` (`mock` or `live`), database, storage and limits.
If the service does not start: `sudo journalctl -u threadform-api -n 80 --no-pager`.

Notes on the unit file:

- **One worker only** (`--workers 1`). The pipeline runs as an in-process background task and Blender is CPU heavy.
  Do not raise the worker count.
- `--proxy-headers` and `--forwarded-allow-ips=127.0.0.1` make the app trust the local reverse proxy for the
  real client IP and HTTPS scheme.
- The service runs as the unprivileged user `threadform` and can write only to `/opt/threadform/backend/.local`
  and its own private `/tmp`.

## 6. Put HTTPS in front with Caddy

Caddy gets and renews Let's Encrypt certificates automatically.

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

Edit the copied `Caddyfile`: replace `api.example.com` with your domain. Then:

```bash
sudo cp /opt/threadform/backend/deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile          # replace api.example.com
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Make sure the DNS record already points at the server before the reload. Caddy needs ports 80 and 443 reachable
from the internet to get the certificate.

**Test from your computer (not from the server):**

```bash
curl -s https://api.example.com/health
curl -s https://api.example.com/api/v1/meta
```

CORS check (must show `access-control-allow-origin: https://threadform-csyrcz.freebuff.site`):

```bash
curl -i -X OPTIONS https://api.example.com/api/v1/fusions \
  -H "Origin: https://threadform-csyrcz.freebuff.site" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: content-type,x-guest-id"
```

### Alternative: nginx

If you already use nginx with certbot, use this server block instead of Caddy:

```nginx
server {
    listen 443 ssl http2;
    server_name api.example.com;

    ssl_certificate     /etc/letsencrypt/live/api.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.example.com/privkey.pem;

    client_max_body_size 8m;   # backend upload limit is 5 MB

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 180s;
    }
}
server {
    listen 80;
    server_name api.example.com;
    return 301 https://$host$request_uri;
}
```

## 7. Connect the hosted website

The frontend reads `NEXT_PUBLIC_API_BASE_URL` **at build time**. Next.js writes the value into the browser
bundle, so a running site must be rebuilt and redeployed after this variable changes. Setting it only on the
server that hosts the backend does nothing for the frontend.

1. Set the base URL of the API, including the `/api/v1` prefix and no trailing slash:
   `NEXT_PUBLIC_API_BASE_URL=https://api.example.com/api/v1`
2. Rebuild the frontend and deploy it again.
   - Self-hosted frontend: put the line in `.env.production` (or the build environment) and run
     `npm ci && npm run build`, then restart the Next.js server.
   - Freebuff-hosted site (`https://threadform-csyrcz.freebuff.site`): the value must be present during the Sites
     build. Either set it as a build variable for the site before you deploy again, or ask in the chat to rebuild
     the site against your API URL. The repo keeps the value empty by default so no unfinished server URL is
     committed.
3. `next.config.ts` automatically allows images from `/media` on the backend host when the URL is set at build
   time. No extra image setting is needed.

After the redeploy, open `https://threadform-csyrcz.freebuff.site/studio`. The **Fusion studio** panel is now
active: it shows the backend mode (`LIVE` or `MOCK`) and the limits from `/api/v1/meta`, instead of the
"Frontend only · no backend" notice.

The backend env file must allow the site's origin in `CORS_ORIGINS`
(`https://threadform-csyrcz.freebuff.site` and `https://threadform-csyrcz-preview.freebuff.site`). If you add
another frontend domain, add it there too and restart the API.

## 8. Test a fusion on the live site

1. Open `https://threadform-csyrcz.freebuff.site/submit` and upload a sketch (PNG, JPG or WEBP, max 5 MB).
   The result must say "Stored on the server".
2. Open `/studio`. Pick 3–5 sketches (or press shuffle). Optionally add a direction.
3. Press **Start fusion**. The panel shows each stage: analysing, designing, generating artwork, processing 3D,
   uploading, completed.
4. When it completes, press **Open in the 3D studio**. The generated GLB loads from the backend.
   - In mock mode the labels say mock. In live mode they say AI generated. If the image model was unavailable
     and procedural artwork was used, they say "AI design · procedural artwork".
   - If the Gemini image model returns `429` with `limit: 0`, enable billing/quota for the image model on your
     Google AI Studio project, or keep `ARTWORK_FALLBACK=procedural`.
   - A job is marked completed only when the GLB passed validation and was stored. If Blender fails, the job is
     marked failed and shows the error.

Useful checks while testing:

```bash
curl -s https://api.example.com/api/v1/meta        # mode, database, storage, limits
sudo journalctl -u threadform-api -f               # live logs
```

## 9. Optional: Supabase

1. In the Supabase SQL editor, run `backend/supabase/migrations/0001_init.sql`.
2. In `/etc/threadform/threadform-api.env` set `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` and
   `ENVIRONMENT=production`.
3. Seed the sample data once:
   `cd /opt/threadform/backend && sudo -u threadform .venv/bin/python -m app.seed`
4. `sudo systemctl restart threadform-api`, then check `/health` shows database `supabase`.

The service-role key is server-only. Never put it in the frontend or in a `NEXT_PUBLIC_*` variable.

## 10. Optional: Inngest

Without Inngest the pipeline runs as an in-process background task, which is fine for one server.
For Inngest Cloud, set `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` and point Inngest at
`https://api.example.com/api/inngest`. Run only one API worker either way.

## 11. Day-to-day operations

```bash
# update to the latest code
cd /opt/threadform && sudo -u threadform git pull origin main
cd /opt/threadform/backend && sudo -u threadform .venv/bin/pip install -r requirements.txt
sudo systemctl restart threadform-api
```

- Logs: `sudo journalctl -u threadform-api -f`
- Restart: `sudo systemctl restart threadform-api`
- Stop: `sudo systemctl stop threadform-api`
- Backup (local storage mode): copy `/opt/threadform/backend/.local` (SQLite file `threadform.sqlite3` and
  `media/`). With Supabase, use Supabase backups.
- If you restart the service during a job, that job stops. Start it again from the studio.
- Disk use grows with the number of uploads and generated garments. Watch free space with `df -h`.

Do not run more than one API process against the same local SQLite folder. If you need more capacity, move to
Supabase first.

## 12. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Fusion panel still says "Frontend only · no backend" | Site was built without `NEXT_PUBLIC_API_BASE_URL` | Rebuild and redeploy the frontend with the variable set (step 7). |
| Browser console: CORS policy error | Site origin missing from `CORS_ORIGINS` | Add the exact origin (scheme + host, no trailing slash) and restart `threadform-api`. |
| Browser console: mixed content blocked | `NEXT_PUBLIC_API_BASE_URL` uses `http://` | Use the `https://` URL. |
| 502 from Caddy | API is down or did not start | `sudo systemctl status threadform-api`, then `sudo journalctl -u threadform-api -n 80`. |
| Banner says "Backend temporarily unavailable" after some time | On blitz.cloud Free the backend slept after 30 minutes with no browser visit. API calls and health polls do not count as visits. | The page wakes it by itself; wait a few seconds. To avoid sleep, use a paid plan or your own server. Do not use uptime pings. |
| Startup error: `ENVIRONMENT=production requires SUPABASE_URL...` | `production` set without Supabase | Set Supabase keys, or set `ENVIRONMENT=development`. |
| Startup error: `AI_MODE=live requires GEMINI_API_KEY` | `AI_MODE=live` with no key | Add the key, or use `AI_MODE=auto` or `mock`. |
| Job fails at `processing_3d`: Blender not found | Wrong `BLENDER_BIN` | Set it to the real binary (`/opt/blender/blender`) and test `--version`. |
| Job fails at `processing_3d`: Blender timed out | Server too slow or overloaded | Raise `BLENDER_TIMEOUT_SECONDS`, use a faster CPU, or wait for other jobs to finish. |
| Job fails at `generating_artwork` in live mode | Gemini key, quota, model name problem, or `ARTWORK_FALLBACK=fail` | Read the job error and the logs; check the Gemini key and model names. Use `ARTWORK_FALLBACK=procedural`, or enable image-model quota. |
| Garment says "AI design · procedural artwork" | The Gemini image model failed (often free-tier quota 0) | This is expected without image-model quota. Enable billing for the image model to get AI artwork. |
| Certificate not issued | DNS not pointing at the server, or ports 80/443 closed | Fix DNS/firewall, then `sudo systemctl restart caddy` and check `journalctl -u caddy`. |
| Upload returns 413 | Proxy body limit too small | Keep the 8 MB proxy limit shown in the Caddyfile / nginx example. |

## 13. Security notes

- Keep `.env` and `/etc/threadform/threadform-api.env` private. Never commit keys. The Gemini key and the
  Supabase service-role key stay on the server only.
- Keep port 8000 bound to `127.0.0.1`; expose only ports 80 and 443.
- `REQUIRE_AUTH=false` is the prototype default: anonymous visitors can write, limited per visitor key and per
  hour. Set `REQUIRE_AUTH=true` only when clients send Supabase Auth bearer tokens (the current frontend has no
  sign-in UI).
- AI cost: set `AI_MODE=mock` while you test the server, and set the `GEMINI_*_USD_*` variables to see cost
  estimates. Actual billing is controlled by your Gemini account.
- 3D output is a stylised template preview, not a manufacturing-ready garment.

## 14. Files for this setup

| File | Purpose |
| --- | --- |
| `backend/deploy/threadform-api.env.example` | Server env template. Copy to `/etc/threadform/threadform-api.env`. |
| `backend/deploy/threadform-api.service` | systemd unit. Copy to `/etc/systemd/system/`. |
| `backend/deploy/Caddyfile` | HTTPS reverse proxy for Caddy 2. Copy to `/etc/caddy/Caddyfile`. |
| `backend/.env.example` | Full list of backend variables (development). |
