# Garment assets

This folder holds the GLB files used by the 3D studio (`/studio`).

## The sample garment

`sample-garment.glb` is a **sample asset**. It is a simple, original, procedurally
generated dress form made for this prototype. It is **not** AI generated and not
a production garment. The studio labels it as a sample in its interface.

The file is produced by `scripts/generate-sample-garment.mjs` (`npm run generate:garment`).
It is a valid glTF 2.0 binary with two materials:

| Material | Part | Recoloured by the studio |
| --- | --- | --- |
| `Shell` | Dress body | Yes — colour options |
| `Trim` | Waist band and neckline detail | No (stays dark) |

## Adding your own garment

1. Export your model as **glTF Binary (.glb)** from Blender, CLO 3D, Marvelous
   Designer, or any glTF exporter. Keep it under ~5 MB where possible.
2. Place it in `public/models/`, for example `public/models/atelier-coat-01.glb`.
3. Register it in `lib/mock-data.ts` on the garment entry:

   ```ts
   modelUrl: "/models/atelier-coat-01.glb",
   ```

   If `NEXT_PUBLIC_MODEL_BASE_URL` points at a CDN, use a relative path such as
   `"atelier-coat-01.glb"`.
4. Open `/studio?garment=<garment-id>`. To recolour the garment, name its main
   material `Shell`; the studio tints materials named `Shell`.

## If a model is missing or fails to load

The studio shows a clear error message, keeps the information panel usable, and
offers a retry button. The rest of the site is not affected.
