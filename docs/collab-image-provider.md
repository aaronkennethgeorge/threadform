# Collaborative image generation: quota behaviour and free alternative

## What changed

- **No automatic retry on 429/quota errors.** Gemini text/vision calls and image
  calls stop after the first 429 (or quota/billing error). The fallback text
  model is not called after a quota error.
- **Clear error.** The session stores a short error and an error code such as
  `image_quota_exhausted`. The studio shows “Image-generation quota reached” and
  the display view shows “Image quota reached · canvas saved”.
- **Canvas is saved first.** BLEND ALL flattens and stores the complete combined
  canvas before any AI call. The Gemini art direction is saved after analysis.
  If image generation fails, layers, the combined canvas and the art direction
  stay on the session and are shown in the studio as **raw canvas**, clearly not
  final AI artwork.
- **Retry.** After quota resets, the button reads “Retry BLEND ALL”. No layers
  need to be redrawn.
- **No placeholder artwork.** Nothing is saved as `finalArtwork` unless the
  image provider returned a real, readable image. Solo garment studio keeps its
  existing labelled procedural fallback.
- Projection mapping and the display view are unchanged apart from the shorter
  quota message and retry link.

## Free image-generation alternative (December 2026)

**Chosen: Cloudflare Workers AI `@cf/black-forest-labs/flux-2-klein-4b` (FLUX.2 [klein] 4B).**
It supports image-to-image editing, which the final textile step needs.

- Free plan: **10,000 Neurons per day**, resets at 00:00 UTC. Free Workers fail
  with 429 after the daily limit.
- Cost: about 5.37 Neurons per input 512×512 tile and 26.05 Neurons per output
  512×512 tile. A 1024×1280 output uses about 130 output Neurons, so roughly
  60–90 artworks per day depending on input size.
- Input: multipart form with `prompt`, `width=1024`, `height=1280`, optional
  `seed`, and the combined canvas as `input_image_0` (up to 4 input images).
- Output: JSON with a base64 image, validated with Pillow before saving.

Other options checked:

| Option | Finding |
| --- | --- |
| Gemini image models | No free tier; test key returns 429 with quota 0. |
| Hugging Face Inference Providers | Image-to-image works, but free credits are limited and not recurring. |
| Pollinations | Free image models need a positive Quest/paid balance. |
| Pixazo.ai | Paid credits or sponsored use; not a recurring free option. |
| GrexLabs keyless API | Unverified trust; not chosen. |

## How to enable Cloudflare

Gemini still needs `GEMINI_API_KEY` for text/vision analysis. Add these server
variables to the backend:

```text
COLLAGE_IMAGE_PROVIDER=auto
CLOUDFLARE_ACCOUNT_ID=<your Cloudflare account id>
CLOUDFLARE_API_TOKEN=<Workers AI token>
CLOUDFLARE_IMAGE_MODEL=@cf/black-forest-labs/flux-2-klein-4b
CLOUDFLARE_TIMEOUT_SECONDS=120
```

`auto` uses Cloudflare when both values are set, otherwise Gemini. To force a
provider, use `gemini` or `cloudflare`. Solo studio and Gemini text analysis do
not change.

If Cloudflare returns 429, THREADFORM also stops after one request and shows a
clear allowance error with the saved raw canvas.
