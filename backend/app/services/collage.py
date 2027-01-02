"""Shared-canvas flattening and print-size normalisation helpers.

``flatten_shared_canvas`` builds the COMPLETE combined canvas from every
participant layer and the current blend controls. That image is sent to Gemini
for the final premium textile artwork. It is an input to AI, not a substitute
for AI output. No garments, clothing mockups or 3D models are created here.
"""

from __future__ import annotations

import hashlib
import io
import math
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
    seed = _stable(f"{item.id}:{index}:{total}")
    angle = ((seed % 41) - 20) + (16 if echo else 0)
    if echo:
        angle = -angle
    # Every layer is large enough to overlap the others in one shared mass.
    factor = min(
        (COMBINED_WIDTH * 0.56 * comp_scale) / max(1, layer.width),
        (COMBINED_HEIGHT * 0.58 * comp_scale) / max(1, layer.height),
    )
    factor = _clamp(factor * (0.86 + (seed % 22) / 100.0), 0.08, 4.0)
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
        base_alpha *= 0.32
    base_alpha = _clamp(base_alpha, 0.0, 1.0)
    if base_alpha <= 0.004:
        return Image.new("RGBA", (COMBINED_WIDTH, COMBINED_HEIGHT), (0, 0, 0, 0)), "normal"

    rgb = rotated.convert("RGB")
    strength = max(0.3, item.intensity * (0.65 + global_intensity * 0.55))
    rgb = ImageEnhance.Color(rgb).enhance(_clamp(0.76 + strength * 0.45, 0.55, 1.5))
    rgb = ImageEnhance.Contrast(rgb).enhance(_clamp(0.88 + strength * 0.2, 0.75, 1.25))
    prepared = rgb.convert("RGBA")
    prepared.putalpha(rotated.getchannel("A").point(lambda value: int(value * base_alpha)))

    # Overlap every drawing around the centre in a tight spiral. There are no
    # grid cells or separate boxes: each layer crosses and blends with others.
    spiral_scale = {"balanced": 1.0, "layered": 1.12, "bold": 0.72, "airy": 1.35}.get(composition, 1.0)
    if total <= 1:
        centre_x, centre_y = COMBINED_WIDTH / 2, COMBINED_HEIGHT / 2
    else:
        progress = (index + 1) / total
        theta = index * 2.399963 + (seed % 360) * math.pi / 180.0 * 0.15
        radius = (0.22 + 0.42 * math.sqrt(progress)) * spiral_scale
        if echo:
            theta += 2.4
            radius *= 1.25
        centre_x = (
            COMBINED_WIDTH / 2
            + math.cos(theta) * radius * COMBINED_WIDTH * 0.62
            + rng.uniform(-0.025, 0.025) * COMBINED_WIDTH
        )
        centre_y = (
            COMBINED_HEIGHT / 2
            + math.sin(theta) * radius * COMBINED_HEIGHT * 0.48
            + rng.uniform(-0.02, 0.02) * COMBINED_HEIGHT
        )
    left = int(round(centre_x - prepared.width / 2))
    top = int(round(centre_y - prepared.height / 2))
    full = Image.new("RGBA", (COMBINED_WIDTH, COMBINED_HEIGHT), (0, 0, 0, 0))
    # Paste without a mask: prepared already carries its own alpha, and using it
    # as a mask too would square the opacity and wash the colours out.
    full.paste(prepared, (left, top))
    # Prefer modes that keep each contributor's colours recognisable on the
    # light paper ground. Overlay/hard-light wash colours out on light grounds.
    layer_modes = ("normal", "multiply", "normal", "darken")
    mode = layer_modes[(seed + index) % len(layer_modes)]
    if echo:
        mode = "multiply"
    return full, mode


def _layer_colour(image: Image.Image) -> tuple[int, int, int] | None:
    """Average visible colour of a layer, composited on the paper ground."""
    try:
        rgb = Image.new("RGB", image.size, PAPER)
        rgb.paste(image, (0, 0), image.getchannel("A"))
        pixel = rgb.resize((1, 1), Image.Resampling.BOX).getpixel((0, 0))
        return (int(pixel[0]), int(pixel[1]), int(pixel[2]))
    except Exception:  # noqa: BLE001
        return None


def _connect_layers(canvas: Image.Image, colours: list[tuple[int, int, int]], rng: random.Random) -> None:
    """Draw soft flowing ribbons that tie the drawings into one artwork."""
    if len(colours) < 2:
        return
    overlay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    width, height = canvas.size
    accents = colours[:4]
    for index, colour in enumerate(accents):
        if index % 2 == 0:
            start = (rng.uniform(-0.08, 0.2) * width, rng.uniform(0.05, 0.95) * height)
            end = (rng.uniform(0.8, 1.08) * width, rng.uniform(0.05, 0.95) * height)
        else:
            start = (rng.uniform(0.05, 0.95) * width, rng.uniform(-0.08, 0.2) * height)
            end = (rng.uniform(0.05, 0.95) * width, rng.uniform(0.8, 1.08) * height)
        control = (
            width / 2 + rng.uniform(-0.28, 0.28) * width,
            height / 2 + rng.uniform(-0.24, 0.24) * height,
        )
        points: list[tuple[float, float]] = []
        for step in range(41):
            t = step / 40
            x = (1 - t) ** 2 * start[0] + 2 * (1 - t) * t * control[0] + t**2 * end[0]
            y = (1 - t) ** 2 * start[1] + 2 * (1 - t) * t * control[1] + t**2 * end[1]
            points.append((x, y))
        alpha = rng.randint(34, 70)
        line_width = rng.randint(7, 18)
        draw.line(points, fill=(*colour, alpha), width=line_width, joint="curve")
        for step in range(2, 40, 4):
            x, y = points[step]
            radius = rng.uniform(1.8, 3.4)
            draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=(*colour, alpha + 40))
    canvas.paste(Image.alpha_composite(canvas.convert("RGBA"), overlay).convert("RGB"))


def flatten_shared_canvas(layers: list[CollageInput], controls: dict, *, seed: str) -> bytes:
    """Combine every contribution into ONE unified shared canvas (PNG bytes)."""
    rng = random.Random(seed)
    canvas = _ground(rng)
    prepared: list[tuple[int, CollageInput, Image.Image]] = []
    for index, item in enumerate(layers):
        try:
            prepared.append((index, item, _prepare_layer(item.image_bytes)))
        except Exception:  # noqa: BLE001 - a broken layer must not stop the combined canvas
            continue

    composition = str(controls.get("composition") or "balanced")
    for index, item, image in prepared:
        overlay, mode = _prepared_layer_overlay(
            image,
            index=index,
            total=len(prepared),
            item=item,
            controls=controls,
            rng=rng,
        )
        _paste_blend(canvas, overlay, mode)
        if len(prepared) > 1 and composition == "layered" and len(prepared) <= 12:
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

    colours: list[tuple[int, int, int]] = []
    for _, _, image in prepared:
        colour = _layer_colour(image)
        if colour is not None and all(sum(abs(a - b) for a, b in zip(colour, seen)) > 45 for seen in colours):
            colours.append(colour)
    _connect_layers(canvas, colours, rng)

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
