"""Demo content seeded into an empty database, matching the frontend sample data.

The three sample garments use ``sample-garment.glb`` and ``modelIsSample: true``.
They are labelled in the UI and are NOT AI output.
"""

from __future__ import annotations

import uuid

SEED_NAMESPACE = uuid.UUID("7c1d6a8e-3b1f-4c52-9d7a-2f6b8e4c9a10")

# Files copied from backend/assets/seed into storage during initialisation.
SEED_FILES = {
    **{f"sketches/seed/sketch-{i:02d}.jpg": f"sketch-{i:02d}.jpg" for i in range(1, 13)},
    **{f"garments/seed/garment-{i:02d}.jpg": f"garment-{i:02d}.jpg" for i in range(1, 4)},
    "garments/seed/sample-garment.glb": "sample-garment.glb",
}


def seed_id(kind: str, key: str) -> str:
    return str(uuid.uuid5(SEED_NAMESPACE, f"{kind}:{key}"))


def seeded_contributor_id(key: str) -> str:
    return seed_id("contributor", key)


def seeded_sketch_id(key: str) -> str:
    return seed_id("sketch", key)


def seeded_garment_id(key: str) -> str:
    return seed_id("garment", key)


CONTRIBUTORS: list[dict] = [
    {
        "id": seeded_contributor_id("c-01"),
        "name": "Mara Lindqvist",
        "handle": "@maralind",
        "location": "Gothenburg",
        "discipline": "Fashion design student",
        "bio": "Draws outerwear with heavy shoulders and soft waists.",
        "avatarUrl": None,
        "role": "contributor",
        "createdAt": "2026-10-01T09:00:00.000Z",
    },
    {
        "id": seeded_contributor_id("c-02"),
        "name": "Idris Okafor",
        "handle": "@idrisdraws",
        "location": "Lagos",
        "discipline": "Illustrator",
        "bio": "Works in ink. Interested in drape and movement.",
        "avatarUrl": None,
        "role": "contributor",
        "createdAt": "2026-10-02T09:00:00.000Z",
    },
    {
        "id": seeded_contributor_id("c-03"),
        "name": "Sena Aydin",
        "handle": "@senaknit",
        "location": "Istanbul",
        "discipline": "Knitwear developer",
        "bio": "Sketches modular knits and thinks in seams.",
        "avatarUrl": None,
        "role": "contributor",
        "createdAt": "2026-10-03T09:00:00.000Z",
    },
    {
        "id": seeded_contributor_id("c-04"),
        "name": "Jules Marchand",
        "handle": "@atelierjm",
        "location": "Paris",
        "discipline": "Tailor",
        "bio": "Cuts suits on paper first. Always.",
        "avatarUrl": None,
        "role": "contributor",
        "createdAt": "2026-10-04T09:00:00.000Z",
    },
    {
        "id": seeded_contributor_id("c-05"),
        "name": "Noor Haddad",
        "handle": "@noorstudio",
        "location": "Amman",
        "discipline": "Product designer",
        "bio": "Adds pockets, straps and drawcords to everything.",
        "avatarUrl": None,
        "role": "contributor",
        "createdAt": "2026-10-05T09:00:00.000Z",
    },
    {
        "id": seeded_contributor_id("c-06"),
        "name": "Theo van Dijk",
        "handle": "@theovd",
        "location": "Rotterdam",
        "discipline": "Costume maker",
        "bio": "Hoods, capes and closures.",
        "avatarUrl": None,
        "role": "contributor",
        "createdAt": "2026-10-06T09:00:00.000Z",
    },
]

_SKETCH_ROWS = [
    ("s-01", "Folded Horizon coat", "A long trench with a wide shoulder line, deep lapels and a belt that sits high on the waist.", "outerwear", "c-01", "Mara Lindqvist", "2026-11-02T09:10:00.000Z", ["trench", "belted", "structured"], 148),
    ("s-02", "Weight of Light gown", "One-shoulder evening dress with a gathered bodice and a hem that moves like water.", "dresses", "c-02", "Idris Okafor", "2026-11-05T14:25:00.000Z", ["drape", "one-shoulder", "evening"], 203),
    ("s-03", "Orbit knit", "Oversized crew-neck knit built from diagonal panels. Cable columns run from chest to hem.", "knitwear", "c-03", "Sena Aydin", "2026-11-08T11:40:00.000Z", ["knit", "oversized", "modular"], 167),
    ("s-04", "Wide suit, peak lapel", "Double-breasted jacket with a square shoulder and wide trousers pressed with a sharp crease.", "tailoring", "c-04", "Jules Marchand", "2026-11-11T08:05:00.000Z", ["suit", "double-breasted", "wide leg"], 121),
    ("s-05", "Utility pleat skirt", "Pleated midi skirt with cargo pockets, a drawcord waist and a D-ring strap detail.", "bottoms", "c-05", "Noor Haddad", "2026-11-14T16:50:00.000Z", ["pleats", "utility", "cargo"], 96),
    ("s-06", "Toggle hood cape", "Hooded cape with a wrapped front, toggle fastenings and a drawcord at the chest.", "outerwear", "c-06", "Theo van Dijk", "2026-11-17T10:15:00.000Z", ["cape", "hood", "toggle"], 84),
    ("s-07", "Trench study, variant B", "Second pass on the Folded Horizon coat: longer hem, lower belt, softer lapel.", "outerwear", "c-01", "Mara Lindqvist", "2026-11-20T13:30:00.000Z", ["trench", "variant", "longline"], 73),
    ("s-08", "Drape study, variant B", "A lighter version of the one-shoulder gown with a slimmer skirt and a longer sash.", "dresses", "c-02", "Idris Okafor", "2026-11-23T09:45:00.000Z", ["drape", "sash", "variant"], 88),
    ("s-09", "Ribbed knit, variant B", "Cropped take on the Orbit knit. Same panel logic, ribbed hem, wider cuff.", "knitwear", "c-03", "Sena Aydin", "2026-11-26T15:10:00.000Z", ["knit", "cropped", "variant"], 64),
    ("s-10", "Soft suit, variant B", "The wide suit redrawn with a softer shoulder and a longer jacket body.", "tailoring", "c-04", "Jules Marchand", "2026-11-29T08:20:00.000Z", ["suit", "soft shoulder", "variant"], 59),
    ("s-11", "Pleat skirt, variant B", "Utility skirt with deeper pleats and a single large pocket on the left side.", "bottoms", "c-05", "Noor Haddad", "2026-12-02T12:00:00.000Z", ["pleats", "utility", "variant"], 51),
    ("s-12", "Wind cape, variant B", "A shorter hooded cape with a diagonal wrap and two toggle closures.", "accessories", "c-01", "Mara Lindqvist", "2026-12-05T17:05:00.000Z", ["cape", "hood", "accessory"], 47),
]


def _key_contributor(key: str) -> dict:
    return next(c for c in CONTRIBUTORS if c["id"] == seeded_contributor_id(key))


SKETCHES: list[dict] = []
for key, title, description, category, contributor_key, contributor_name, created_at, tags, likes in _SKETCH_ROWS:
    number = key.split("-")[1]
    SKETCHES.append(
        {
            "id": seeded_sketch_id(key),
            "title": title,
            "description": description,
            "category": category,
            "contributorId": seeded_contributor_id(contributor_key),
            "contributorName": contributor_name,
            "createdAt": created_at,
            "tags": tags,
            "baseLikes": likes,
            "imagePath": f"sketches/seed/sketch-{number}.jpg",
            "mimeType": "image/jpeg",
            "analysis": None,
            "analysisMode": None,
            "ownerKey": f"seed:{contributor_key}",
        }
    )


GARMENTS: list[dict] = [
    {
        "id": seeded_garment_id("g-01"),
        "name": "Weight of Light",
        "category": "Dresses / Draped evening",
        "conceptImageUrlPath": "garments/seed/garment-02.jpg",
        "modelPath": "garments/seed/sample-garment.glb",
        "modelIsSample": True,
        "subtitle": "One-shoulder gown · sample study",
        "designDescription": "A single shoulder carries the whole silhouette. The bodice is gathered along one diagonal, then released at the waist into a skirt of long, uneven folds. A sash falls from the shoulder and breaks the outline on the right side. (Sample copy — written by hand for the prototype, not generated by AI.)",
        "year": "2026",
        "status": "sample",
        "generationMode": "sample",
        "palette": [
            {"id": "bone", "name": "Bone", "hex": "#e6ded0"},
            {"id": "tobacco", "name": "Tobacco", "hex": "#b98a5e"},
            {"id": "ink", "name": "Ink", "hex": "#23262b"},
            {"id": "moss", "name": "Moss", "hex": "#5c6a52"},
        ],
        "defaultColourId": "bone",
        "materials": [
            {"part": "Shell", "composition": "Silk crêpe (concept)", "finish": "Matte, fluid drape", "note": "Recoloured live by the colour options."},
            {"part": "Trim", "composition": "Satin binding (concept)", "finish": "Low sheen", "note": "Waist and neckline bands in the sample model."},
        ],
        "contributingSketchIds": [seeded_sketch_id("s-02"), seeded_sketch_id("s-08"), seeded_sketch_id("s-05")],
        "tags": ["drape", "evening", "one-shoulder"],
        "createdAt": "2026-11-30T10:00:00.000Z",
        "jobId": None,
    },
    {
        "id": seeded_garment_id("g-02"),
        "name": "Folded Horizon",
        "category": "Outerwear / Long coat",
        "conceptImageUrlPath": "garments/seed/garment-01.jpg",
        "modelPath": "garments/seed/sample-garment.glb",
        "modelIsSample": True,
        "subtitle": "Belted trench · sample study",
        "designDescription": "Two trench studies were read together: a high belted waist from one, a longer and softer hem from the other. The result keeps the wide shoulder and deep lapel, then relaxes below the belt so the coat can move. (Sample copy — written by hand for the prototype, not generated by AI.)",
        "year": "2026",
        "status": "sample",
        "generationMode": "sample",
        "palette": [
            {"id": "stone", "name": "Stone", "hex": "#cfc6b6"},
            {"id": "tobacco", "name": "Tobacco", "hex": "#8d5f3c"},
            {"id": "slate", "name": "Slate", "hex": "#4a5560"},
            {"id": "ink", "name": "Ink", "hex": "#262523"},
        ],
        "defaultColourId": "stone",
        "materials": [
            {"part": "Shell", "composition": "Cotton gabardine (concept)", "finish": "Dry, firm hand", "note": "Recoloured live by the colour options."},
            {"part": "Trim", "composition": "Leather belt (concept)", "finish": "Semi-matte"},
        ],
        "contributingSketchIds": [seeded_sketch_id("s-01"), seeded_sketch_id("s-07"), seeded_sketch_id("s-04")],
        "tags": ["outerwear", "belted", "structured"],
        "createdAt": "2026-11-30T09:30:00.000Z",
        "jobId": None,
    },
    {
        "id": seeded_garment_id("g-03"),
        "name": "Orbit Knit",
        "category": "Knitwear / Modular",
        "conceptImageUrlPath": "garments/seed/garment-03.jpg",
        "modelPath": "garments/seed/sample-garment.glb",
        "modelIsSample": True,
        "subtitle": "Panel knit · sample study",
        "designDescription": "A knit assembled from diagonal panels that meet at the sternum. Cable columns run down the body, the cuffs are wide and the hem sits slightly short so the panel seams stay visible. (Sample copy — written by hand for the prototype, not generated by AI.)",
        "year": "2026",
        "status": "sample",
        "generationMode": "sample",
        "palette": [
            {"id": "oat", "name": "Oat", "hex": "#d8cdb8"},
            {"id": "clay", "name": "Clay", "hex": "#a2664a"},
            {"id": "moss", "name": "Moss", "hex": "#5d6a50"},
            {"id": "charcoal", "name": "Charcoal", "hex": "#2e2e2d"},
        ],
        "defaultColourId": "oat",
        "materials": [
            {"part": "Shell", "composition": "Wool-cotton blend (concept)", "finish": "Brushed, soft", "note": "Recoloured live by the colour options."},
            {"part": "Trim", "composition": "Ribbed binding (concept)", "finish": "Elastic, matte"},
        ],
        "contributingSketchIds": [seeded_sketch_id("s-03"), seeded_sketch_id("s-09"), seeded_sketch_id("s-11")],
        "tags": ["knit", "modular", "oversized"],
        "createdAt": "2026-11-30T09:00:00.000Z",
        "jobId": None,
    },
]
