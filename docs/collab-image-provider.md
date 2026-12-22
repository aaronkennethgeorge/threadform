# Collaborative image generation: Cloudflare FLUX workflow

## Provider routing

BLEND ALL uses two providers with separate jobs:

1. **Gemini text/vision** analyses the complete combined canvas and writes the
   structured art direction (title, palette, composition, motifs, texture notes,
   harmony notes and layer instructions).
2. **Cloudflare Workers AI FLUX.2 [klein] 4B**
   (`@cf/black-forest-labs/flux-2-klein-4b`) is the default and only provider
   for the final collaborative image.

The request to Cloudflare includes both:

- Gemini's full art direction and prompt, including the theme and blend controls.
- The complete combined canvas as `input_image_0` (multipart PNG).

BLEND ALL never calls Gemini's image-generation endpoint. The Gemini image
model stays available only for the solo garment studio. No procedural or mock
artwork is used for collaborative final artwork.

## Image behaviour

- The complete combined canvas and Gemini art direction are saved before the
  Cloudflare call. If the call fails, the studio shows the raw saved canvas,
  not fake artwork.
- Cloudflare errors are shown clearly. HTTP 429/quota errors stop after one
  request and never retry automatically. Use **Retry BLEND ALL** after the free
  allowance resets.
- A successful response is validated as a real image, normalised to the
  print-ready 2400 × 3000 PNG and shown as a high-quality 2D abstract textile
  composition with preview, fullscreen, projection display and PNG download.

## Server configuration

Gemini needs `GEMINI_API_KEY` for the analysis. Add these server-side values to
the backend environment (never commit them, never expose them to the browser):

```text
COLLAGE_IMAGE_PROVIDER=cloudflare
CLOUDFLARE_ACCOUNT_ID=<your Cloudflare account id>
CLOUDFLARE_API_TOKEN=<Workers AI token>
CLOUDFLARE_IMAGE_MODEL=@cf/black-forest-labs/flux-2-klein-4b
CLOUDFLARE_TIMEOUT_SECONDS=120
```

Create a Cloudflare API token with **Workers AI: Read/Edit** permission. The
free plan includes 10,000 Neurons per day, reset at 00:00 UTC. A 1024×1280
output uses roughly 130 output Neurons, so about 60–90 images per day are
available depending on input size.

## Errors

| Situation | Result |
| --- | --- |
| Cloudflare credentials missing | Clear `missing_credentials` error; no Gemini image call; canvas saved. |
| Cloudflare 429 / daily allowance used | `image_quota_exhausted`; one request only; canvas and art direction saved; Retry button shown. |
| Cloudflare auth failure | `image_auth_failed`; canvas saved; check server credentials. |
| Invalid or empty image response | `image_generation_failed`; no placeholder saved. |
| Timeout or network error | Clear timeout/network error; canvas saved; retry available. |

Projection mapping, the display view, collaborative drawing, blend controls and
the solo studio keep their existing behaviour.
