import type {
  Contributor,
  Garment,
  PipelineStage,
  ProcessStep,
  Sketch,
  TransformationStep,
} from "@/lib/types";

/**
 * Sample content for the THREADFORM frontend prototype.
 *
 * Everything here is illustrative. Sketches and garment stills are original
 * drawings made for this prototype; no AI system produced them.
 * Replace this module with real API responses (see lib/api.ts).
 */

export const CONTRIBUTORS: Contributor[] = [
  {
    id: "c-01",
    name: "Mara Lindqvist",
    handle: "@maralind",
    location: "Gothenburg",
    discipline: "Fashion design student",
    bio: "Draws outerwear with heavy shoulders and soft waists.",
    sketchCount: 3,
  },
  {
    id: "c-02",
    name: "Idris Okafor",
    handle: "@idrisdraws",
    location: "Lagos",
    discipline: "Illustrator",
    bio: "Works in ink. Interested in drape and movement.",
    sketchCount: 2,
  },
  {
    id: "c-03",
    name: "Sena Aydin",
    handle: "@senaknit",
    location: "Istanbul",
    discipline: "Knitwear developer",
    bio: "Sketches modular knits and thinks in seams.",
    sketchCount: 2,
  },
  {
    id: "c-04",
    name: "Jules Marchand",
    handle: "@atelierjm",
    location: "Paris",
    discipline: "Tailor",
    bio: "Cuts suits on paper first. Always.",
    sketchCount: 2,
  },
  {
    id: "c-05",
    name: "Noor Haddad",
    handle: "@noorstudio",
    location: "Amman",
    discipline: "Product designer",
    bio: "Adds pockets, straps and drawcords to everything.",
    sketchCount: 2,
  },
  {
    id: "c-06",
    name: "Theo van Dijk",
    handle: "@theovd",
    location: "Rotterdam",
    discipline: "Costume maker",
    bio: "Hoods, capes and closures.",
    sketchCount: 1,
  },
];

export const SKETCHES: Sketch[] = [
  {
    id: "s-01",
    title: "Folded Horizon coat",
    description:
      "A long trench with a wide shoulder line, deep lapels and a belt that sits high on the waist.",
    imageUrl: "/images/sketch-01.jpg",
    category: "outerwear",
    contributorId: "c-01",
    contributorName: "Mara Lindqvist",
    createdAt: "2026-11-02T09:10:00.000Z",
    tags: ["trench", "belted", "structured"],
    likes: 148,
  },
  {
    id: "s-02",
    title: "Weight of Light gown",
    description:
      "One-shoulder evening dress with a gathered bodice and a hem that moves like water.",
    imageUrl: "/images/sketch-02.jpg",
    category: "dresses",
    contributorId: "c-02",
    contributorName: "Idris Okafor",
    createdAt: "2026-11-05T14:25:00.000Z",
    tags: ["drape", "one-shoulder", "evening"],
    likes: 203,
  },
  {
    id: "s-03",
    title: "Orbit knit",
    description:
      "Oversized crew-neck knit built from diagonal panels. Cable columns run from chest to hem.",
    imageUrl: "/images/sketch-03.jpg",
    category: "knitwear",
    contributorId: "c-03",
    contributorName: "Sena Aydin",
    createdAt: "2026-11-08T11:40:00.000Z",
    tags: ["knit", "oversized", "modular"],
    likes: 167,
  },
  {
    id: "s-04",
    title: "Wide suit, peak lapel",
    description:
      "Double-breasted jacket with a square shoulder and wide trousers pressed with a sharp crease.",
    imageUrl: "/images/sketch-04.jpg",
    category: "tailoring",
    contributorId: "c-04",
    contributorName: "Jules Marchand",
    createdAt: "2026-11-11T08:05:00.000Z",
    tags: ["suit", "double-breasted", "wide leg"],
    likes: 121,
  },
  {
    id: "s-05",
    title: "Utility pleat skirt",
    description:
      "Pleated midi skirt with cargo pockets, a drawcord waist and a D-ring strap detail.",
    imageUrl: "/images/sketch-05.jpg",
    category: "bottoms",
    contributorId: "c-05",
    contributorName: "Noor Haddad",
    createdAt: "2026-11-14T16:50:00.000Z",
    tags: ["pleats", "utility", "cargo"],
    likes: 96,
  },
  {
    id: "s-06",
    title: "Toggle hood cape",
    description:
      "Hooded cape with a wrapped front, toggle fastenings and a drawcord at the chest.",
    imageUrl: "/images/sketch-06.jpg",
    category: "outerwear",
    contributorId: "c-06",
    contributorName: "Theo van Dijk",
    createdAt: "2026-11-17T10:15:00.000Z",
    tags: ["cape", "hood", "toggle"],
    likes: 84,
  },
  {
    id: "s-07",
    title: "Trench study, variant B",
    description:
      "Second pass on the Folded Horizon coat: longer hem, lower belt, softer lapel.",
    imageUrl: "/images/sketch-07.jpg",
    category: "outerwear",
    contributorId: "c-01",
    contributorName: "Mara Lindqvist",
    createdAt: "2026-11-20T13:30:00.000Z",
    tags: ["trench", "variant", "longline"],
    likes: 73,
  },
  {
    id: "s-08",
    title: "Drape study, variant B",
    description:
      "A lighter version of the one-shoulder gown with a slimmer skirt and a longer sash.",
    imageUrl: "/images/sketch-08.jpg",
    category: "dresses",
    contributorId: "c-02",
    contributorName: "Idris Okafor",
    createdAt: "2026-11-23T09:45:00.000Z",
    tags: ["drape", "sash", "variant"],
    likes: 88,
  },
  {
    id: "s-09",
    title: "Ribbed knit, variant B",
    description:
      "Cropped take on the Orbit knit. Same panel logic, ribbed hem, wider cuff.",
    imageUrl: "/images/sketch-09.jpg",
    category: "knitwear",
    contributorId: "c-03",
    contributorName: "Sena Aydin",
    createdAt: "2026-11-26T15:10:00.000Z",
    tags: ["knit", "cropped", "variant"],
    likes: 64,
  },
  {
    id: "s-10",
    title: "Soft suit, variant B",
    description:
      "The wide suit redrawn with a softer shoulder and a longer jacket body.",
    imageUrl: "/images/sketch-10.jpg",
    category: "tailoring",
    contributorId: "c-04",
    contributorName: "Jules Marchand",
    createdAt: "2026-11-29T08:20:00.000Z",
    tags: ["suit", "soft shoulder", "variant"],
    likes: 59,
  },
  {
    id: "s-11",
    title: "Pleat skirt, variant B",
    description:
      "Utility skirt with deeper pleats and a single large pocket on the left side.",
    imageUrl: "/images/sketch-11.jpg",
    category: "bottoms",
    contributorId: "c-05",
    contributorName: "Noor Haddad",
    createdAt: "2026-12-02T12:00:00.000Z",
    tags: ["pleats", "utility", "variant"],
    likes: 51,
  },
  {
    id: "s-12",
    title: "Wind cape, variant B",
    description:
      "A shorter hooded cape with a diagonal wrap and two toggle closures.",
    imageUrl: "/images/sketch-12.jpg",
    category: "accessories",
    contributorId: "c-01",
    contributorName: "Mara Lindqvist",
    createdAt: "2026-12-05T17:05:00.000Z",
    tags: ["cape", "hood", "accessory"],
    likes: 47,
  },
];

/**
 * Garment concepts.
 *
 * All three entries point at the same GLB file, `sample-garment.glb`, and set
 * `modelIsSample: true`. The studio states this clearly. Swap `modelUrl` for a
 * real garment model when one exists (see public/models/README.md).
 */
export const GARMENTS: Garment[] = [
  {
    id: "g-01",
    name: "Weight of Light",
    category: "Dresses / Draped evening",
    conceptImageUrl: "/images/garment-02.jpg",
    modelUrl: "/models/sample-garment.glb",
    modelIsSample: true,
    subtitle: "One-shoulder gown · sample study",
    designDescription:
      "A single shoulder carries the whole silhouette. The bodice is gathered along one diagonal, then released at the waist into a skirt of long, uneven folds. A sash falls from the shoulder and breaks the outline on the right side. (Sample copy — written by hand for the prototype, not generated by AI.)",
    year: "2026",
    status: "sample",
    palette: [
      { id: "bone", name: "Bone", hex: "#e6ded0" },
      { id: "tobacco", name: "Tobacco", hex: "#b98a5e" },
      { id: "ink", name: "Ink", hex: "#23262b" },
      { id: "moss", name: "Moss", hex: "#5c6a52" },
    ],
    defaultColourId: "bone",
    materials: [
      {
        part: "Shell",
        composition: "Silk crêpe (concept)",
        finish: "Matte, fluid drape",
        note: "Recoloured live by the colour options.",
      },
      {
        part: "Trim",
        composition: "Satin binding (concept)",
        finish: "Low sheen",
        note: "Waist and neckline bands in the sample model.",
      },
    ],
    contributingSketchIds: ["s-02", "s-08", "s-05"],
    tags: ["drape", "evening", "one-shoulder"],
  },
  {
    id: "g-02",
    name: "Folded Horizon",
    category: "Outerwear / Long coat",
    conceptImageUrl: "/images/garment-01.jpg",
    modelUrl: "/models/sample-garment.glb",
    modelIsSample: true,
    subtitle: "Belted trench · sample study",
    designDescription:
      "Two trench studies were read together: a high belted waist from one, a longer and softer hem from the other. The result keeps the wide shoulder and deep lapel, then relaxes below the belt so the coat can move. (Sample copy — written by hand for the prototype, not generated by AI.)",
    year: "2026",
    status: "sample",
    palette: [
      { id: "stone", name: "Stone", hex: "#cfc6b6" },
      { id: "tobacco", name: "Tobacco", hex: "#8d5f3c" },
      { id: "slate", name: "Slate", hex: "#4a5560" },
      { id: "ink", name: "Ink", hex: "#262523" },
    ],
    defaultColourId: "stone",
    materials: [
      {
        part: "Shell",
        composition: "Cotton gabardine (concept)",
        finish: "Dry, firm hand",
        note: "Recoloured live by the colour options.",
      },
      {
        part: "Trim",
        composition: "Leather belt (concept)",
        finish: "Semi-matte",
      },
    ],
    contributingSketchIds: ["s-01", "s-07", "s-04"],
    tags: ["outerwear", "belted", "structured"],
  },
  {
    id: "g-03",
    name: "Orbit Knit",
    category: "Knitwear / Modular",
    conceptImageUrl: "/images/garment-03.jpg",
    modelUrl: "/models/sample-garment.glb",
    modelIsSample: true,
    subtitle: "Panel knit · sample study",
    designDescription:
      "A knit assembled from diagonal panels that meet at the sternum. Cable columns run down the body, the cuffs are wide and the hem sits slightly short so the panel seams stay visible. (Sample copy — written by hand for the prototype, not generated by AI.)",
    year: "2026",
    status: "sample",
    palette: [
      { id: "oat", name: "Oat", hex: "#d8cdb8" },
      { id: "clay", name: "Clay", hex: "#a2664a" },
      { id: "moss", name: "Moss", hex: "#5d6a50" },
      { id: "charcoal", name: "Charcoal", hex: "#2e2e2d" },
    ],
    defaultColourId: "oat",
    materials: [
      {
        part: "Shell",
        composition: "Wool-cotton blend (concept)",
        finish: "Brushed, soft",
        note: "Recoloured live by the colour options.",
      },
      {
        part: "Trim",
        composition: "Ribbed binding (concept)",
        finish: "Elastic, matte",
      },
    ],
    contributingSketchIds: ["s-03", "s-09", "s-11"],
    tags: ["knit", "modular", "oversized"],
  },
];

/* -------------------------------------------------------------------------- */
/* Editorial content                                                          */
/* -------------------------------------------------------------------------- */

export const HOW_IT_WORKS: ProcessStep[] = [
  {
    index: "01",
    title: "Draw or upload a sketch",
    body: "Draw front and back garment views in the sketch studio, or upload an existing drawing. A pencil line is enough to start.",
    now: "The sketch studio supports mouse, touch and stylus drawing with PNG download. The upload screen validates and previews files.",
    later: "The image is stored and linked to a contributor profile.",
  },
  {
    index: "02",
    title: "Read the drawing",
    body: "A vision model studies each sketch for silhouette, seams, material cues and proportions.",
    now: "The studio calls Gemini vision for each submitted view when the backend is connected; mock readings are labelled.",
    later: "A vision service returns a structured reading of each sketch.",
  },
  {
    index: "03",
    title: "Compose a concept",
    body: "Front and back views are read together. Shared ideas are kept, conflicts are resolved, and one garment blueprint is proposed.",
    now: "The studio displays the returned blueprint, palette and design description alongside the preview.",
    later: "A reasoning and image model drafts the concept and records which sketch contributed what.",
  },
  {
    index: "04",
    title: "Build the preview",
    body: "The blueprint goes into the existing Blender pipeline, which applies the artwork to a UV-mapped template and saves the GLB for projection mapping.",
    now: "The design library stores each garment with its blueprint, palette, materials and source sketches.",
    later: "A garment generator produces a GLB per concept, stored outside the frontend code.",
  },
];

export const TRANSFORMATION_STEPS: TransformationStep[] = [
  {
    id: "sketches",
    index: "01",
    title: "Original sketches",
    body: "The hand drawings that start the process. Each keeps its contributor, category and notes.",
  },
  {
    id: "analysis",
    index: "02",
    title: "AI concept analysis",
    body: "The backend vision engine extracts shapes, motifs, colours, details and uncertain elements from each sketch. Live AI when configured; otherwise a labelled mock reading.",
  },
  {
    id: "composition",
    index: "03",
    title: "Design composition",
    body: "A reasoning step combines the readings into one blueprint with palette, fabrics, placement and contributor credits.",
  },
  {
    id: "final",
    index: "04",
    title: "Final garment preview",
    body: "Generated garments use a Blender-built template preview (tshirt, hoodie, jacket) with generated artwork and keep the GLB for projection mapping. Sample concepts use hand-made visuals. Not manufacturing-ready.",
  },
];

export const PIPELINE_STAGES: PipelineStage[] = [
  {
    id: "upload",
    index: "01",
    title: "Sketch uploads",
    summary: "A human drawing enters the system as an image plus a little context.",
    detail:
      "The upload form accepts PNG, JPG and WEBP files up to 5 MB, checks the file type before anything else happens, and lets the contributor pick a category and add a description. The backend checks the file again, stores it in object storage and creates the sketch record and vision job.",
    inputs: ["Image file", "Category", "Optional title and description"],
    outputs: ["Stored image reference", "Sketch record"],
    now: "Draw front and back views in the sketch studio, or upload and preview a file.",
    later: "Multipart upload to the API, file in Supabase Storage, row in Postgres.",
  },
  {
    id: "vision",
    index: "02",
    title: "AI vision analysis",
    summary: "Computer vision reads the drawing as a set of design facts.",
    detail:
      "A vision model looks at silhouette, shoulder and hem lines, seams, closures, pockets and texture cues. The result is a structured description, not free text: stable keys the later steps can reason over. Confidence is recorded so weak readings can be shown to a curator.",
    inputs: ["Sketch image"],
    outputs: ["Structured garment attributes", "Confidence notes"],
    now: "Connected: the sketch studio sends front and back views to Gemini vision, or a labelled mock reading.",
    later: "A vision model called from the backend, results cached per sketch.",
  },
  {
    id: "reasoning",
    index: "03",
    title: "Design reasoning",
    summary: "A language model combines several readings into one design direction.",
    detail:
      "When a garment draws on more than one sketch, something has to decide what stays. The reasoning step weighs the attributes, proposes a coherent garment, writes the design description, and keeps a record of which sketch contributed which idea. That record is what the studio shows as sketch references.",
    inputs: ["Structured attributes from one or more sketches", "Optional curator prompt"],
    outputs: ["Design brief", "Contribution map", "Design description"],
    now: "Connected: the sketch studio displays the generated blueprint and records which view contributed what.",
    later: "A reasoning model behind a job queue, with the brief stored with the garment.",
  },
  {
    id: "texture",
    index: "04",
    title: "Texture generation",
    summary: "The concept gains surface: weave, colour, finish.",
    detail:
      "Texture generation turns material notes into image textures and a palette. Colour options are generated as a small family that respects the fabric, not a generic hue shift. Every output is stored next to the garment for Blender and for projection mapping.",
    inputs: ["Design brief", "Material notes"],
    outputs: ["Base colour textures", "Normal / roughness maps", "Palette options"],
    now: "Connected: Gemini image artwork is used when quota is available; otherwise procedural artwork is labelled.",
    later: "Image generation for textures, stored in object storage and served via CDN.",
  },
  {
    id: "garment3d",
    index: "05",
    title: "3D garment processing",
    summary: "The design becomes geometry that can be viewed and dressed.",
    detail:
      "Garment geometry is produced or adapted from pattern data, given materials, optimised for the web, and exported as glTF Binary. Files stay outside the frontend source and are served from a model folder or a CDN. A garment record stores the model URL, materials and palette.",
    inputs: ["Design brief", "Textures", "Pattern data"],
    outputs: ["Optimised GLB file", "Garment record"],
    now: "Connected: headless Blender builds a template preview and GLB for each submitted sketch.",
    later: "A garment pipeline in the backend, output published to storage.",
  },
  {
    id: "designs",
    index: "06",
    title: "Design management",
    summary: "Every garment is reviewed and managed with its blueprint and sources.",
    detail:
      "The design library shows each concept with its preview, palette, materials, blueprint, source sketches and origin label. AI-generated, mock pipeline and sample content stay clearly separated. The GLB output is kept for projection mapping instead of an in-browser 3D viewer.",
    inputs: ["Blender preview", "Blueprint", "Garment record"],
    outputs: ["Design library", "GLB for projection mapping"],
    now: "Working: design library with previews, blueprint details, sketch references and origins.",
    later: "More designs, saved colourways and projection-mapping presets per contributor.",
  },
];
