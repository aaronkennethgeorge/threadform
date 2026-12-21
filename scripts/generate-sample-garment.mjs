// Builds public/models/sample-garment.glb — a simple, original sample dress
// form used by the 3D studio. This is a clearly labelled SAMPLE ASSET:
// it is generated procedurally here, not designed by AI and not a real garment.
//
// Run with: npm run generate:garment
//
// Output: glTF 2.0 binary (.glb) with two meshes sharing one scene:
//   - "Shell" (dress body)   → material "Shell", recoloured by the studio
//   - "Trim"  (waist + neck) → material "Trim", dark accent

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const OUT_DIR = path.join(process.cwd(), "public", "models");
const OUT_FILE = path.join(OUT_DIR, "sample-garment.glb");

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */

const SEGMENTS = 96; // around the body
const HEIGHT = 1.72;
const RING_COUNT = 72;

/** Smoothstep interpolation between two values. */
const smooth = (t) => t * t * (3 - 2 * t);

/**
 * Body profile: rx / rz radius of an elliptic cross-section at height t (0..1).
 * 0 = hem, 0.46 = waist, 0.66 = bust, 0.86 = shoulders, 1 = neckline.
 */
const PROFILE = [
  [0.0, 0.66, 0.46], // hem (flared skirt)
  [0.1, 0.6, 0.42],
  [0.24, 0.5, 0.34],
  [0.36, 0.38, 0.26],
  [0.46, 0.29, 0.2], // waist
  [0.56, 0.36, 0.24],
  [0.66, 0.4, 0.27], // bust
  [0.76, 0.42, 0.25],
  [0.84, 0.44, 0.22], // shoulder line
  [0.9, 0.3, 0.17],
  [0.96, 0.19, 0.13],
  [1.0, 0.165, 0.12], // neckline
];

function profileAt(t) {
  let a = PROFILE[0];
  let b = PROFILE[PROFILE.length - 1];
  for (let i = 0; i < PROFILE.length - 1; i++) {
    if (t >= PROFILE[i][0] && t <= PROFILE[i + 1][0]) {
      a = PROFILE[i];
      b = PROFILE[i + 1];
      break;
    }
  }
  const span = b[0] - a[0] || 1;
  const k = smooth(Math.min(1, Math.max(0, (t - a[0]) / span)));
  return { rx: a[1] + (b[1] - a[1]) * k, rz: a[2] + (b[2] - a[2]) * k };
}

/**
 * Point on the dress surface.
 * Adds soft pleats near the hem and a gentle bias drape so the silhouette
 * reads as fabric rather than a perfect lathe shape.
 */
function surfacePoint(t, theta) {
  const { rx, rz } = profileAt(t);
  const skirt = Math.max(0, 1 - t / 0.5); // 1 at hem → 0 at waist
  const pleat = 1 + 0.055 * skirt * Math.cos(theta * 9);
  const flare = 1 + 0.02 * skirt * Math.cos(theta * 2 + 0.6);
  const bias = 0.045 * Math.sin(Math.PI * t) * Math.cos(theta - 0.8); // slight asymmetric drape
  const x = Math.cos(theta) * rx * pleat * flare + bias;
  const z = Math.sin(theta) * rz * pleat * flare;
  const y = 0.08 + t * HEIGHT - 0.035 * skirt * Math.cos(theta * 3); // wavy hem
  return [x, y, z];
}

/** Grid mesh from a parametric surface with smooth normals. */
function buildSurface(ringCount, segments, pointAt, flip = false) {
  const positions = [];
  const indices = [];
  for (let r = 0; r <= ringCount; r++) {
    const t = r / ringCount;
    for (let s = 0; s < segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      positions.push(...pointAt(t, theta));
    }
  }
  const row = segments;
  for (let r = 0; r < ringCount; r++) {
    for (let s = 0; s < segments; s++) {
      const a = r * row + s;
      const b = r * row + ((s + 1) % segments);
      const c = (r + 1) * row + s;
      const d = (r + 1) * row + ((s + 1) % segments);
      if (flip) indices.push(a, c, b, b, c, d);
      else indices.push(a, b, c, b, d, c);
    }
  }
  return finishMesh(positions, indices);
}

/** Accumulate smooth vertex normals (area weighted) for an indexed mesh. */
function finishMesh(positions, indices) {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const bx = positions[ib], by = positions[ib + 1], bz = positions[ib + 2];
    const cx = positions[ic], cy = positions[ic + 1], cz = positions[ic + 2];
    const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
    const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    for (const idx of [ia, ib, ic]) {
      normals[idx] += nx;
      normals[idx + 1] += ny;
      normals[idx + 2] += nz;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const l = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= l;
    normals[i + 1] /= l;
    normals[i + 2] /= l;
  }
  return { positions, normals: Array.from(normals), indices };
}

/** A raised band wrapped around the body between two heights. */
function buildBand(t0, t1, offset, segments, thicknessRings = 6) {
  const pointAt = (k, theta) => {
    const t = t0 + (t1 - t0) * k;
    const [x, y, z] = surfacePoint(t, theta);
    const { rx, rz } = profileAt(t);
    const l = Math.hypot(x, z) || 1;
    // Push outward along the horizontal radial direction.
    const nx = x / l;
    const nz = z / l;
    const lift = offset * (0.65 + 0.35 * Math.sin(Math.PI * k));
    return [x + nx * lift, y, z + nz * lift];
  };
  void thicknessRings;
  return buildSurface(thicknessRings, segments, pointAt);
}

function mergeMeshes(meshes) {
  const positions = [];
  const normals = [];
  const indices = [];
  let base = 0;
  for (const m of meshes) {
    positions.push(...m.positions);
    normals.push(...m.normals);
    for (const i of m.indices) indices.push(i + base);
    base += m.positions.length / 3;
  }
  return { positions, normals, indices };
}

/* ------------------------------------------------------------------ */
/* Build the garment                                                   */
/* ------------------------------------------------------------------ */

const shell = buildSurface(RING_COUNT, SEGMENTS, surfacePoint);

// Waist belt and neckline trim, slightly proud of the shell.
const waistBand = buildBand(0.428, 0.492, 0.022, SEGMENTS, 8);
const neckBand = buildBand(0.985, 1.0, 0.012, SEGMENTS, 4);
const shoulderBand = buildBand(0.868, 0.9, 0.01, SEGMENTS, 4);
const trim = mergeMeshes([waistBand, neckBand, shoulderBand]);

/* ------------------------------------------------------------------ */
/* glTF packing                                                        */
/* ------------------------------------------------------------------ */

const chunks = [];
let byteLength = 0;

function addBuffer(typedArray) {
  const bytes = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
  const offset = byteLength;
  chunks.push(bytes);
  byteLength += bytes.byteLength;
  while (byteLength % 4 !== 0) {
    chunks.push(Buffer.from([0]));
    byteLength++;
  }
  return { byteOffset: offset, byteLength: bytes.byteLength };
}

const accessors = [];
const bufferViews = [];
const meshes = [];

function addMeshData(name, materialIndex, geo) {
  const pos = new Float32Array(geo.positions);
  const nor = new Float32Array(geo.normals);
  const idx = new Uint32Array(geo.indices);

  const posView = addBuffer(pos);
  bufferViews.push({ buffer: 0, ...posView, target: 34962 });
  accessors.push({
    bufferView: bufferViews.length - 1,
    componentType: 5126,
    count: pos.length / 3,
    type: "VEC3",
    min: minMax(pos, 3, "min"),
    max: minMax(pos, 3, "max"),
  });
  const posAccessor = accessors.length - 1;

  const norView = addBuffer(nor);
  bufferViews.push({ buffer: 0, ...norView, target: 34962 });
  accessors.push({
    bufferView: bufferViews.length - 1,
    componentType: 5126,
    count: nor.length / 3,
    type: "VEC3",
  });
  const norAccessor = accessors.length - 1;

  const idxView = addBuffer(idx);
  bufferViews.push({ buffer: 0, ...idxView, target: 34963 });
  accessors.push({
    bufferView: bufferViews.length - 1,
    componentType: 5125,
    count: idx.length,
    type: "SCALAR",
  });
  const idxAccessor = accessors.length - 1;

  meshes.push({
    name,
    primitives: [
      {
        attributes: { POSITION: posAccessor, NORMAL: norAccessor },
        indices: idxAccessor,
        material: materialIndex,
        mode: 4,
      },
    ],
  });
}

function minMax(arr, stride, which) {
  const out = [];
  for (let c = 0; c < stride; c++) {
    let v = arr[c];
    for (let i = c; i < arr.length; i += stride) {
      v = which === "min" ? Math.min(v, arr[i]) : Math.max(v, arr[i]);
    }
    out.push(Number(v.toFixed(5)));
  }
  return out;
}

addMeshData("Shell", 0, shell);
addMeshData("Trim", 1, trim);

const gltf = {
  asset: {
    version: "2.0",
    generator: "THREADFORM scripts/generate-sample-garment.mjs",
    extras: {
      note: "Sample asset for the THREADFORM prototype. Not AI generated, not a production garment.",
    },
  },
  scene: 0,
  scenes: [{ name: "SampleGarment", nodes: [0, 1] }],
  nodes: [
    { name: "Shell", mesh: 0 },
    { name: "Trim", mesh: 1 },
  ],
  meshes,
  materials: [
    {
      name: "Shell",
      pbrMetallicRoughness: {
        baseColorFactor: [0.84, 0.81, 0.75, 1],
        metallicFactor: 0.0,
        roughnessFactor: 0.78,
      },
      doubleSided: true,
    },
    {
      name: "Trim",
      pbrMetallicRoughness: {
        baseColorFactor: [0.055, 0.055, 0.06, 1],
        metallicFactor: 0.15,
        roughnessFactor: 0.55,
      },
      doubleSided: true,
    },
  ],
  accessors,
  bufferViews,
  buffers: [{ byteLength: 0 }],
};

// Pad binary chunk to a 4-byte boundary.
const bin = Buffer.concat(chunks);
while (bin.byteLength % 4 !== 0) {
  // handled by padding loop above, kept as a safety net
  break;
}
gltf.buffers[0].byteLength = bin.byteLength;

const json = Buffer.from(JSON.stringify(gltf), "utf8");
const jsonPad = (4 - (json.byteLength % 4)) % 4;
const jsonChunk = Buffer.concat([json, Buffer.alloc(jsonPad, 0x20)]);

const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); // "glTF"
header.writeUInt32LE(2, 4); // version 2
header.writeUInt32LE(12 + 8 + jsonChunk.byteLength + 8 + bin.byteLength, 8);

const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonChunk.byteLength, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(bin.byteLength, 0);
binHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

const glb = Buffer.concat([header, jsonHeader, jsonChunk, binHeader, bin]);

await mkdir(OUT_DIR, { recursive: true });
await writeFile(OUT_FILE, glb);

const triCount = (shell.indices.length + trim.indices.length) / 3;
console.log(`Wrote ${path.relative(process.cwd(), OUT_FILE)} (${(glb.byteLength / 1024).toFixed(1)} KB, ${triCount} triangles)`);
