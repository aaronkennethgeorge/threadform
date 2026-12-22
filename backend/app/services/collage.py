"""Shared-canvas flattening and print-size normalisation helpers.

``flatten_shared_canvas`` builds the COMPLETE combined canvas from every
participant layer and the current blend controls. That image is sent to Gemini
for the final premium textile artwork. It is an input to AI, not a substitute
for AI output. No garments, clothing mockups or 3D models are created here.
"""

from __future__ import annotations

import hashlib
import io
import random

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, UnidentifiedImageError

from app.engines.base import CollageInput
from app.errors import ProviderError

COMBINED_WIDTH = 1440
COMBINED_HEIGHT = 1800
PRINT_WIDTH = 2400
PRINT_HEIGHT = 3000
PAPER = (239, 233, 222)

BLEND_FUNCTIONS = {
    "multiply": ImageChops.multiply,
    "screen": ImageChops.screen,
    "overlay": ImageChops.overlay,
    "soft_light": ImageChops.soft_light,
    "hard_light": ImageChops.hard_light,
    "lighten": ImageChops.lighter,
    "darken": ImageChops.darker,
}
BLEND_MODES = ("normal", "multiply", "screen", "overlay", "soft_light", "hard_light", "lighten", "darken")


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _stable(seed: str) -> int:
    return int(hashlib.sha256(seed.encode("utf-8")).hexdigest()[:8], 16)


def _prepare_layer(data: bytes) -> Image.Image:
    """Open a layer and crop it to its useful marks.

    Canvas exports have transparent backgrounds. Uploaded images may have a
    near-white paper background; those light pixels are made transparent so
    layers overlap like printed textile panels.
    """
    with Image.open(io.BytesIO(data)) as raw:
        image = raw.convert("RGBA")

    alpha = image.getchannel("A")
    if alpha.getextrema()[0] < 250:
        bbox = alpha.getbbox()
        if bbox:
            pad = 6
            return image.crop(
                (
                    max(0, bbox[0] - pad),
                    max(0, bbox[1] - pad),
                    min(image.width, bbox[2] + pad),
                    min(image.height, bbox[3] + pad),
                )
            )
        return image

    rgb = image.convert("RGB")
    r, g, b = rgb.split()
    lightest = ImageChops.darker(ImageChops.darker(r, g), b)
    mask = lightest.point(lambda value: 0 if value > 232 else 255)
    content = mask.histogram()[255]
    total = max(1, image.width * image.height)
    if content > total * 0.025:
        cut = rgb.convert("RGBA")
        cut.putalpha(mask)
        bbox = mask.getbbox()
        if bbox:
            pad = 6
            cut = cut.crop(
                (
                    max(0, bbox[0] - pad),
                    max(0, bbox[1] - pad),
                    min(cut.width, bbox[2] + pad),
                    min(cut.height, bbox[3] + pad),
                )
            )
        return cut
    return image


def _ground(rng: random.Random) -> Image.Image:
    """A quiet woven-paper ground for the complete combined canvas."""
    canvas = Image.new("RGB", (COMBINED_WIDTH, COMBINED_HEIGHT), PAPER)
    weave = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(weave)
    for x in range(0, canvas.width, 6):
        draw.line([(x, 0), (x, canvas.height)], fill=(255, 252, 244, rng.randint(7, 16)), width=1)
        draw.line([(x + 2, 0), (x + 2, canvas.height)], fill=(40, 34, 28, rng.randint(4, 10)), width=1)
    for y in range(0, canvas.height, 6):
        draw.line([(0, y), (canvas.width, y)], fill=(255, 252, 244, rng.randint(7, 16)), width=1)
        draw.line([(0, y + 2), (canvas.width, y + 2)], fill=(40, 34, 28, rng.randint(4, 10)), width=1)
    woven = Image.alpha_composite(canvas.convert("RGBA"), weave).convert("RGB")
    noise = Image.effect_noise(canvas.size, 18).convert("L")
    noise_rgb = Image.merge("RGB", (noise, noise, noise))
    textured = ImageChops.overlay(woven, noise_rgb)
    return Image.blend(woven, textured, 0.09)


def _paste_blend(base: Image.Image, layer: Image.Image, mode: str) -> None:
    if mode == "normal" or mode not in BLEND_FUNCTIONS:
        base.paste(layer, (0, 0), layer)
        return
    blended = BLEND_FUNCTIONS[mode](base.convert("RGB"), layer.convert("RGB"))
    base.paste(blended, (0, 0), layer.getchannel("A"))


def _prepared_layer_overlay(
    layer: Image.Image,
    *,
    index: int,
    total: int,
    item: CollageInput,
    controls: dict,
    rng: random.Random,
    echo: bool = False,
) -> tuple[Image.Image, str]:
    composition = str(controls.get("composition") or "balanced")
    comp_scale = {"balanced": 1.0, "layered": 1.08, "bold": 1.25, "airy": 0.86}.get(composition, 1.0)
    seed = _stable(f"{item.id}:{index}")
    angle = ((seed % 25) - 12) + (18 if echo else 0)
    if echo:
        angle = -angle
    factor = min(
        (COMBINED_WIDTH * 0.64 * comp_scale) / max(1, layer.width),
        (COMBINED_HEIGHT * 0.68 * comp_scale) / max(1, layer.height),
    )
    factor = _clamp(factor * (0.9 + (seed % 20) / 100.0), 0.08, 4.0)
    width = max(48, int(layer.width * factor))
    height = max(48, int(layer.height * factor))
    resized = layer.resize((width, height), Image.Resampling.LANCZOS)
    if echo:
        resized = resized.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    rotated = resized.rotate(angle, expand=True, resample=Image.Resampling.BICUBIC)

    global_opacity = _clamp(float(controls.get("opacity", 80)) / 100.0, 0.0, 1.0)
    global_intensity = _clamp(float(controls.get("intensity", 65)) / 100.0, 0.0, 1.0)
    base_alpha = (
        global_opacity
        * _clamp(item.opacity, 0.0, 1.0)
        * (0.58 + 0.42 * global_intensity)
    )
    if echo:
        base_alpha *= 0.46
    base_alpha = _clamp(base_alpha, 0.0, 1.0)
    if base_alpha <= 0.004:
        return Image.new("RGBA", (COMBINED_WIDTH, COMBINED_HEIGHT), (0, 0, 0, 0)), "normal"

    rgb = rotated.convert("RGB")
    strength = max(0.3, item.intensity * (0.65 + global_intensity * 0.55))
    rgb = ImageEnhance.Color(rgb).enhance(_clamp(0.76 + strength * 0.45, 0.55, 1.5))
    rgb = ImageEnhance.Contrast(rgb).enhance(_clamp(0.88 + strength * 0.2, 0.75, 1.25))
    prepared = rgb.convert("RGBA")
    prepared.putalpha(rotated.getchannel("A").point(lambda value: int(value * base_alpha)))

    offset_scale = 1.22 if composition == "airy" else 1.0
    columns = max(2, round(total**0.5))
    grid_x = ((index % columns) - (columns - 1) / 2) / max(1, columns)
    grid_y = ((index // columns) - max(0, (total - 1) // columns) / 2) / max(1, columns)
    jitter_x = rng.uniform(-0.035, 0.035) * COMBINED_WIDTH
    jitter_y = rng.uniform(-0.03, 0.03) * COMBINED_HEIGHT
    centre_x = COMBINED_WIDTH / 2 + (grid_x * 1.15 + rng.uniform(-0.06, 0.06)) * COMBINED_WIDTH * offset_scale + jitter_x
    centre_y = COMBINED_HEIGHT / 2 + (grid_y * 1.05 + rng.uniform(-0.05, 0.05)) * COMBINED_HEIGHT * offset_scale + jitter_y
    left = int(round(centre_x - prepared.width / 2))
    top = int(round(centre_y - prepared.height / 2))
    full = Image.new("RGBA", (COMBINED_WIDTH, COMBINED_HEIGHT), (0, 0, 0, 0))
    full.paste(prepared, (left, top), prepared)
    mode = BLEND_MODES[(seed + index) % len(BLEND_MODES)]
    if echo:
        mode = "soft_light" if mode != "soft_light" else "screen"
    return full, mode


def flatten_shared_canvas(layers: list[CollageInput], controls: dict, *, seed: str) -> bytes:
    """Combine every contribution into the complete shared canvas (PNG bytes)."""
    rng = random.Random(seed)
    canvas = _ground(rng)
    prepared: list[tuple[int, CollageInput, Image.Image]] = []
    for index, item in enumerate(layers):
        try:
            prepared.append((index, item, _prepare_layer(item.image_bytes)))
        except Exception:  # noqa: BLE001 - a broken layer must not stop the combined canvas
            continue

    composition = str(controls.get("composition") or "balanced")
    for position, (index, item, image) in enumerate(prepared):
        overlay, mode = _prepared_layer_overlay(
            image,
            index=index,
            total=len(prepared),
            item=item,
            controls=controls,
            rng=rng,
        )
        _paste_blend(canvas, overlay, mode)
        if composition == "layered" and len(prepared) <= 12:
            echo_overlay, echo_mode = _prepared_layer_overlay(
                image,
                index=index,
                total=len(prepared),
                item=item,
                controls=controls,
                rng=rng,
                echo=True,
            )
            _paste_blend(canvas, echo_overlay, echo_mode)

    buffer = io.BytesIO()
    canvas.save(buffer, format="PNG", compress_level=6)
    return buffer.getvalue()


def normalise_final_artwork(data: bytes) -> tuple[bytes, int, int]:
    """Validate the Gemini artwork and prepare a high-resolution print PNG."""
    try:
        with Image.open(io.BytesIO(data)) as image:
            image.load()
            converted = image.convert("RGB")
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise ProviderError(
            "Gemini returned an image that could not be read. Try BLEND ALL again.",
            code="bad_artwork",
        ) from exc

    target_ratio = PRINT_WIDTH / PRINT_HEIGHT
    width, height = converted.size
    ratio = width / max(1, height)
    if abs(ratio - target_ratio) > 0.01:
        if ratio > target_ratio:
            new_width = int(round(height * target_ratio))
            left = (width - new_width) // 2
            converted = converted.crop((left, 0, left + new_width, height))
        else:
            new_height = int(round(width / target_ratio))
            top = (height - new_height) // 2
            converted = converted.crop((0, top, width, top + new_height))

    if converted.size != (PRINT_WIDTH, PRINT_HEIGHT):
        converted = converted.resize((PRINT_WIDTH, PRINT_HEIGHT), Image.Resampling.LANCZOS)
    converted = converted.filter(ImageFilter.UnsharpMask(radius=1.1, percent=55, threshold=2))

    buffer = io.BytesIO()
    converted.save(buffer, format="PNG", compress_level=6)
    return buffer.getvalue(), PRINT_WIDTH, PRINT_HEIGHT
