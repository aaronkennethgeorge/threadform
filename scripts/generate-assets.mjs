// Generates the local illustration assets for THREADFORM:
//   public/images/sketch-01.jpg … sketch-12.jpg  (gallery sketches)
//   public/images/garment-01.jpg … garment-03.jpg (garment concept stills)
//   public/images/hero-poster.jpg                 (static poster for the hero 3D area)
//
// These are original vector line drawings rendered to JPEG with sharp.
// They are illustrative sample content, not photos and not AI output.
// Run with: npm run generate:assets

import { mkdir } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

const OUT = path.join(process.cwd(), "public", "images");
const W = 800;
const H = 1067;

/* ------------------------------------------------------------------ */
/* Small drawing helpers                                               */
/* ------------------------------------------------------------------ */

/** Deterministic pseudo random generator so output is stable. */
function rng(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

const P = (d, w = 3, o = 1, extra = "") =>
  `<path d="${d}" stroke-width="${w}"${o < 1 ? ` opacity="${o}"` : ""}${extra ? " " + extra : ""}/>`;
const L = (x1, y1, x2, y2, w = 1.6, o = 1) => P(`M ${x1} ${y1} L ${x2} ${y2}`, w, o);
const C = (cx, cy, r, w = 2, o = 1) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" stroke-width="${w}"${o < 1 ? ` opacity="${o}"` : ""}/>`;
const E = (cx, cy, rx, ry, w = 2, o = 1) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" stroke-width="${w}"${o < 1 ? ` opacity="${o}"` : ""}/>`;

/** Short hatch strokes between two guide points. */
function hatch(x1, y1, x2, y2, count, len, angleDeg, w = 1.2, o = 0.55) {
  const r = rng(Math.round(x1 * 13 + y1 * 7 + count));
  const rad = (angleDeg * Math.PI) / 180;
  let out = "";
  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const cx = x1 + (x2 - x1) * t + (r() - 0.5) * 6;
    const cy = y1 + (y2 - y1) * t + (r() - 0.5) * 6;
    const l = len * (0.7 + r() * 0.5);
    out += L(
      +(cx - Math.cos(rad) * l * 0.5).toFixed(1),
      +(cy - Math.sin(rad) * l * 0.5).toFixed(1),
      +(cx + Math.cos(rad) * l * 0.5).toFixed(1),
      +(cy + Math.sin(rad) * l * 0.5).toFixed(1),
      w,
      o,
    );
  }
  return out;
}

/** Rib ticks crossing a short segment (used for cuffs, collars, hems). */
function ribTicks(x1, y1, x2, y2, count, len) {
  let out = "";
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len0 = Math.hypot(dx, dy) || 1;
  const nx = -dy / len0;
  const ny = dx / len0;
  for (let i = 1; i < count; i++) {
    const t = i / count;
    const cx = x1 + dx * t;
    const cy = y1 + dy * t;
    out += L(+(cx - nx * len).toFixed(1), +(cy - ny * len).toFixed(1), +(cx + nx * len).toFixed(1), +(cy + ny * len).toFixed(1), 1.2, 0.6);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Garment drawings (abstracted fashion illustrations)                 */
/* ------------------------------------------------------------------ */

const drawings = {
  coat() {
    let s = "";
    // collar + neckline
    s += P("M 400 250 Q 400 300 400 330", 2, 0.5);
    s += P("M 340 252 L 300 276 L 250 292", 3.4);
    s += P("M 460 252 L 500 276 L 550 292", 3.4);
    s += P("M 340 252 Q 400 286 460 252", 2.6);
    s += P("M 340 252 L 372 238 L 400 300 L 428 238 L 460 252", 2.8);
    // lapels
    s += P("M 340 252 L 392 362 L 374 420 L 400 472", 3);
    s += P("M 460 252 L 408 362 L 426 420 L 400 472", 3);
    // left sleeve + side + hem + right side
    s += P("M 250 292 C 226 400 212 520 204 650 L 268 668 C 278 580 292 490 322 420", 3.6);
    s += P("M 550 292 C 574 400 588 520 596 650 L 532 668 C 522 580 508 490 478 420", 3.6);
    s += P("M 322 420 C 334 450 342 476 346 500 C 338 640 316 790 292 905", 3.6);
    s += P("M 478 420 C 466 450 458 476 454 500 C 462 640 484 790 508 905", 3.6);
    s += P("M 292 905 Q 400 914 508 905", 3.4);
    // shoulder seams + epaulettes
    s += P("M 300 276 L 286 312", 1.8, 0.7);
    s += P("M 500 276 L 514 312", 1.8, 0.7);
    s += P("M 262 286 L 320 262", 2, 0.8);
    s += P("M 538 286 L 480 262", 2, 0.8);
    // belt
    s += P("M 343 468 Q 400 478 457 468", 3.2);
    s += P("M 342 502 Q 400 512 458 502", 3.2);
    s += `<rect x="380" y="460" width="40" height="52" rx="3" stroke-width="2.6" fill="none"/>`;
    s += P("M 384 496 L 416 476", 2, 0.8);
    s += C(378, 526, 3.4, 2);
    s += C(422, 526, 3.4, 2);
    // centre opening + buttons
    s += P("M 400 512 L 400 906", 2.4, 0.85);
    for (const y of [552, 612, 672]) {
      s += C(376, y, 3.6, 2);
      s += C(424, y, 3.6, 2);
    }
    // pockets
    s += P("M 326 760 L 374 742", 2.6);
    s += P("M 474 760 L 426 742", 2.6);
    s += P("M 326 760 L 330 772 L 376 754", 1.6, 0.6);
    s += P("M 474 760 L 470 772 L 424 754", 1.6, 0.6);
    // cuffs
    s += L(206, 628, 266, 646, 2.2, 0.8);
    s += L(594, 628, 534, 646, 2.2, 0.8);
    // shading
    s += hatch(336, 560, 314, 800, 12, 34, -24, 1.2, 0.5);
    s += hatch(226, 360, 214, 600, 9, 26, -70, 1.1, 0.4);
    s += hatch(470, 540, 496, 640, 5, 20, 30, 1.1, 0.35);
    return s;
  },

  dress() {
    let s = "";
    // neckline + shoulders (one shoulder)
    s += P("M 318 312 Q 382 344 424 302 Q 464 268 514 296", 3.4);
    s += P("M 318 312 C 328 380 340 442 348 500", 3.4);
    s += P("M 514 296 C 502 380 488 442 470 500", 3.4);
    s += P("M 348 500 Q 409 516 470 500", 2.8);
    // bodice gathering
    s += P("M 366 322 C 372 380 372 440 368 498", 1.6, 0.55);
    s += P("M 404 330 C 400 390 402 450 408 500", 1.6, 0.5);
    s += P("M 450 314 C 444 382 438 440 434 496", 1.6, 0.45);
    // skirt
    s += P("M 348 500 C 300 620 250 780 228 900", 3.6);
    s += P("M 470 500 C 510 620 560 780 586 900", 3.6);
    s += P("M 228 900 Q 292 942 330 916 Q 376 892 408 928 Q 452 952 498 912 Q 548 898 586 900", 3.6);
    // drape folds
    s += P("M 372 512 C 342 640 300 780 280 906", 2, 0.75);
    s += P("M 404 516 C 396 650 374 790 370 914", 2, 0.75);
    s += P("M 438 512 C 454 640 480 780 498 914", 2, 0.75);
    s += P("M 390 516 C 362 640 326 770 306 900", 1.4, 0.45);
    s += P("M 422 516 C 436 650 456 780 470 918", 1.4, 0.45);
    // hip swags
    s += P("M 352 566 Q 408 606 468 562", 2.4, 0.85);
    s += P("M 342 618 Q 408 664 478 614", 2.4, 0.8);
    s += P("M 338 674 Q 408 718 486 668", 2, 0.65);
    // shoulder sash
    s += P("M 498 300 C 556 400 604 560 578 700 C 564 780 588 836 624 866", 3, 0.95);
    s += P("M 512 300 C 574 410 622 566 596 704 C 584 770 600 812 634 842", 2, 0.7);
    s += C(506, 302, 8, 2.6);
    s += P("M 590 846 Q 606 876 636 858", 2, 0.8);
    // shading
    s += hatch(344, 640, 300, 860, 11, 30, -62, 1.15, 0.42);
    s += hatch(478, 600, 540, 840, 9, 26, -58, 1.1, 0.35);
    return s;
  },

  knit() {
    let s = "";
    // collar (ribbed)
    s += P("M 322 286 Q 400 340 478 286", 3.4);
    s += P("M 334 300 Q 400 352 466 300", 2.4, 0.8);
    s += ribTicks(336, 302, 464, 302, 12, 7);
    // shoulders + oversized sleeves
    s += P("M 322 286 L 240 324 C 202 420 180 520 170 620 L 232 652 C 252 562 282 500 316 452", 3.6);
    s += P("M 478 286 L 560 324 C 598 420 620 520 630 620 L 568 652 C 548 562 518 500 484 452", 3.6);
    // body
    s += P("M 316 452 C 306 550 300 650 300 760", 3.6);
    s += P("M 484 452 C 494 550 500 650 500 760", 3.6);
    s += P("M 300 760 Q 400 770 500 760", 3.6);
    // hem rib
    s += P("M 300 730 Q 400 740 500 730", 2.4, 0.8);
    s += ribTicks(302, 736, 498, 736, 22, 11);
    // cuffs
    s += P("M 170 620 L 232 652", 3);
    s += P("M 630 620 L 568 652", 3);
    s += ribTicks(174, 636, 228, 648, 7, 9);
    s += ribTicks(572, 648, 626, 636, 7, 9);
    // modular panel seams
    s += P("M 330 372 L 400 472 L 470 372", 2.4, 0.85);
    s += P("M 322 610 L 400 472 L 478 610", 2.4, 0.85);
    s += P("M 400 472 L 400 736", 1.6, 0.5);
    // cable knit columns
    s += P("M 356 500 C 346 560 366 620 356 690", 1.8, 0.6);
    s += P("M 400 500 C 390 560 410 620 400 690", 1.8, 0.6);
    s += P("M 444 500 C 434 560 454 620 444 690", 1.8, 0.6);
    // shoulder seams
    s += P("M 316 452 L 300 430", 1.6, 0.6);
    s += P("M 484 452 L 500 430", 1.6, 0.6);
    s += hatch(330, 480, 314, 640, 9, 26, 68, 1.15, 0.42);
    s += hatch(206, 380, 186, 560, 9, 24, 66, 1.1, 0.38);
    return s;
  },

  suit() {
    let s = "";
    // shoulders + sleeves
    s += P("M 360 270 L 262 300 L 200 332 C 186 440 186 560 196 684 L 254 696 C 250 590 262 496 292 434", 3.6);
    s += P("M 440 270 L 538 300 L 600 332 C 614 440 614 560 604 684 L 546 696 C 550 590 538 496 508 434", 3.6);
    // neckline + lapels
    s += P("M 360 270 Q 400 300 440 270", 2.6);
    s += P("M 360 270 L 322 352 L 372 374 L 398 452", 3);
    s += P("M 440 270 L 478 352 L 428 374 L 402 452", 3);
    s += P("M 398 452 L 394 664", 2.6);
    s += P("M 402 452 L 428 470 L 446 664", 2.4, 0.75);
    // jacket body
    s += P("M 292 434 C 296 520 296 590 300 642 L 394 664", 3.4);
    s += P("M 508 434 C 504 520 504 590 500 642 L 446 664", 3.4);
    // double-breasted buttons
    for (const y of [494, 552, 610]) {
      s += C(372, y, 4.6, 2);
      s += C(428, y, 4.6, 2);
    }
    s += C(372, 494, 1.4, 2, 0.8);
    s += C(428, 552, 1.4, 2, 0.8);
    // pocket flaps
    s += P("M 306 588 L 362 580", 2.6);
    s += P("M 494 588 L 438 580", 2.6);
    // trousers
    s += P("M 330 660 L 470 660", 3);
    s += P("M 330 688 L 470 688", 2.2, 0.75);
    s += P("M 330 688 C 310 780 282 868 252 950", 3.6);
    s += P("M 392 700 C 388 790 386 876 384 950", 3.6);
    s += P("M 470 688 C 490 780 518 868 548 950", 3.6);
    s += P("M 408 700 C 412 790 414 876 416 950", 3.6);
    s += P("M 252 950 Q 318 958 384 950", 3.2);
    s += P("M 416 950 Q 482 958 548 950", 3.2);
    // creases + pleats
    s += P("M 326 710 C 306 800 282 876 262 946", 1.6, 0.55);
    s += P("M 474 710 C 494 800 518 876 538 946", 1.6, 0.55);
    // cuffs
    s += L(198, 664, 252, 676, 2, 0.7);
    s += L(602, 664, 548, 676, 2, 0.7);
    // shading
    s += hatch(212, 380, 200, 640, 10, 24, 76, 1.1, 0.4);
    s += hatch(322, 720, 292, 900, 10, 28, 74, 1.15, 0.42);
    s += hatch(486, 470, 500, 600, 6, 20, -28, 1.05, 0.35);
    return s;
  },

  skirt() {
    let s = "";
    // waistband
    s += P("M 296 286 L 504 286 L 508 328 L 290 328 Z", 3.2);
    s += P("M 300 306 L 500 306", 1.4, 0.5);
    s += C(400, 308, 6.5, 2.4);
    s += P("M 394 308 L 406 308", 2.4);
    // drawcords
    s += P("M 386 328 C 374 384 388 434 370 480", 2.8);
    s += P("M 414 328 C 428 376 420 428 440 486", 2.8);
    s += `<rect x="364" y="480" width="13" height="24" rx="3" stroke-width="2.4" fill="none"/>`;
    s += `<rect x="434" y="486" width="13" height="24" rx="3" stroke-width="2.4" fill="none"/>`;
    // silhouette
    s += P("M 290 328 C 268 520 232 720 196 882", 3.6);
    s += P("M 508 328 C 530 520 568 720 604 882", 3.6);
    s += P("M 196 882 Q 400 908 604 882", 3.6);
    // pleats
    const pleatTop = [326, 352, 378, 402, 428, 454, 480];
    const pleatBottom = [252, 296, 342, 386, 434, 482, 540];
    for (let i = 0; i < pleatTop.length; i++) {
      const xt = pleatTop[i];
      const xb = pleatBottom[i];
      const mx = (xt + xb) / 2 + (i < 3 ? -8 : 8);
      s += P(`M ${xt} 330 C ${xt - (xt - xb) * 0.15} 520 ${mx} 700 ${xb} 892`, 1.9, 0.72);
      s += P(`M ${xt + 5} 330 C ${xt + 2} 500 ${mx + 9} 700 ${xb + 12} 892`, 1.2, 0.36);
    }
    s += ribTicks(300, 336, 500, 336, 16, 8);
    // cargo pockets (left)
    s += P("M 258 540 L 338 542 L 342 664 L 262 664 Z", 2.8);
    s += P("M 256 540 L 340 542 L 334 582 L 266 580 Z", 2.6);
    s += C(300, 564, 4, 2);
    s += P("M 262 664 L 338 664", 1.6, 0.6);
    s += P("M 276 566 L 276 664", 1.2, 0.35);
    // cargo pockets (right, mirrored)
    s += P("M 462 542 L 542 540 L 538 664 L 458 664 Z", 2.8);
    s += P("M 460 542 L 544 540 L 534 580 L 466 582 Z", 2.6);
    s += C(500, 564, 4, 2);
    s += P("M 462 664 L 538 664", 1.6, 0.6);
    // utility strap + D-ring
    s += P("M 456 492 L 520 462 L 540 480 L 470 514", 2.8);
    s += C(548, 494, 10, 2.6);
    s += C(548, 494, 5, 2);
    s += P("M 536 486 L 560 500", 2, 0.8);
    // belt loops
    s += `<rect x="312" y="280" width="14" height="56" stroke-width="2.2" fill="none"/>`;
    s += `<rect x="474" y="280" width="14" height="56" stroke-width="2.2" fill="none"/>`;
    // shading
    s += hatch(250, 700, 214, 856, 9, 28, -70, 1.15, 0.42);
    s += hatch(512, 690, 556, 852, 9, 26, -64, 1.1, 0.35);
    return s;
  },

  cape() {
    let s = "";
    // hood
    s += P("M 400 170 C 330 176 300 240 306 302 C 310 340 330 358 352 364", 3.6);
    s += P("M 400 170 C 470 176 500 240 494 302 C 490 340 470 358 448 364", 3.6);
    s += P("M 352 364 C 342 302 358 250 400 244 C 442 250 458 302 448 364", 3.2);
    s += P("M 400 170 L 400 244", 1.6, 0.5, `stroke-dasharray="7 8"`);
    s += P("M 366 268 C 382 256 420 256 436 268", 2, 0.65);
    s += hatch(366, 330, 436, 330, 7, 18, 0, 1.1, 0.4);
    // shoulders + cape
    s += P("M 352 364 L 252 384 C 220 520 200 700 184 900", 3.6);
    s += P("M 448 364 L 548 384 C 580 520 600 700 616 900", 3.6);
    s += P("M 184 900 Q 250 942 300 906 Q 350 946 400 912 Q 450 946 500 906 Q 550 942 616 900", 3.6);
    // hood-to-shoulder seams
    s += P("M 306 302 L 272 376", 2, 0.6);
    s += P("M 494 302 L 528 376", 2, 0.6);
    // wrap front
    s += P("M 404 380 C 424 520 446 700 458 930", 3);
    s += P("M 396 380 C 384 520 376 700 372 924", 2, 0.55);
    // folds
    s += P("M 300 434 C 280 580 260 740 250 898", 2.2, 0.75);
    s += P("M 340 444 C 325 600 322 750 328 904", 2.2, 0.75);
    s += P("M 500 434 C 520 580 540 740 550 898", 2.2, 0.75);
    s += P("M 460 444 C 475 600 478 750 472 904", 2.2, 0.75);
    s += P("M 268 470 C 252 600 234 740 222 880", 1.4, 0.4);
    s += P("M 532 470 C 548 600 566 740 578 880", 1.4, 0.4);
    // toggle fastenings
    s += C(372, 372, 9, 2.6);
    s += C(428, 372, 9, 2.6);
    s += P("M 381 372 L 419 372", 2.4, 0.75);
    s += P("M 392 400 C 380 456 392 500 378 544", 2.6);
    s += `<rect x="370" y="544" width="15" height="26" rx="4" stroke-width="2.4" fill="none"/>`;
    s += P("M 430 400 C 446 448 438 494 452 530", 2.4, 0.8);
    s += C(454, 536, 6.5, 2.2);
    // shading
    s += hatch(232, 560, 204, 840, 12, 30, -78, 1.15, 0.42);
    s += hatch(560, 560, 592, 840, 10, 26, -70, 1.1, 0.34);
    return s;
  },
};

/* ------------------------------------------------------------------ */
/* Sketch sheet rendering                                              */
/* ------------------------------------------------------------------ */

const SKETCHES = [
  { key: "coat", fig: "FIG. 01", label: "TRENCH STUDY / SHELL + BELT", note: "front view · graphite" },
  { key: "dress", fig: "FIG. 02", label: "DRAPED GOWN / ONE SHOULDER", note: "front view · ink" },
  { key: "knit", fig: "FIG. 03", label: "MODULAR KNIT / PANEL SEAMS", note: "front view · charcoal" },
  { key: "suit", fig: "FIG. 04", label: "WIDE SUIT / PEAK LAPEL", note: "front view · pencil + pencil" },
  { key: "skirt", fig: "FIG. 05", label: "UTILITY SKIRT / PLEAT + CARGO", note: "flat study · fineliner" },
  { key: "cape", fig: "FIG. 06", label: "HOODED CAPE / TOGGLE CLOSURE", note: "front view · ink" },
  { key: "coat", fig: "FIG. 07", label: "TRENCH STUDY / VARIANT B", note: "front view · graphite" },
  { key: "dress", fig: "FIG. 08", label: "DRAPED GOWN / VARIANT B", note: "front view · ink" },
  { key: "knit", fig: "FIG. 09", label: "MODULAR KNIT / VARIANT B", note: "front view · charcoal" },
  { key: "suit", fig: "FIG. 10", label: "WIDE SUIT / VARIANT B", note: "front view · pencil" },
  { key: "skirt", fig: "FIG. 11", label: "UTILITY SKIRT / VARIANT B", note: "flat study · fineliner" },
  { key: "cape", fig: "FIG. 12", label: "HOODED CAPE / VARIANT B", note: "front view · ink" },
];

const PAPERS = ["#e9e3d7", "#e4ded1", "#eee9df", "#dfd8ca", "#e7e1d6", "#ece6db"];
const INKS = ["#1e1d1c", "#23272d", "#2a2520", "#1b2126", "#252321", "#1f1e1d"];
const ACCENTS = ["#9a5b35", "#3d5a76", "#6d6a3a", "#8c4a3f", "#4c5a4d", "#7a5c3e"];

function sketchSvg(index) {
  const def = SKETCHES[index];
  const paper = PAPERS[index % PAPERS.length];
  const ink = INKS[(index * 3 + 1) % INKS.length];
  const accent = ACCENTS[(index * 2 + 1) % ACCENTS.length];
  const r = rng(index * 97 + 11);

  // A few stray graphite marks and speckles make the sheet feel handled.
  let specks = "";
  for (let i = 0; i < 16; i++) {
    const x = +(r() * W).toFixed(1);
    const y = +(r() * H).toFixed(1);
    const len = +(4 + r() * 26).toFixed(1);
    const ang = r() * Math.PI;
    specks += L(x, y, +(x + Math.cos(ang) * len).toFixed(1), +(y + Math.sin(ang) * len).toFixed(1), 0.9, 0.16);
  }
  // registration marks
  const marks =
    L(40, 60, 74, 60, 1.2, 0.45) +
    L(57, 43, 57, 77, 1.2, 0.45) +
    C(57, 60, 11, 1.1, 0.4) +
    L(726, 60, 760, 60, 1.2, 0.45) +
    L(743, 43, 743, 77, 1.2, 0.45) +
    C(743, 60, 11, 1.1, 0.4) +
    L(40, 990, 90, 990, 1.2, 0.4) +
    L(40, 1004, 66, 1004, 1.2, 0.4) +
    L(710, 990, 760, 990, 1.2, 0.4) +
    L(734, 1004, 760, 1004, 1.2, 0.4);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <radialGradient id="paper" cx="42%" cy="38%" r="85%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.28"/>
      <stop offset="55%" stop-color="#ffffff" stop-opacity="0"/>
      <stop offset="100%" stop-color="#3b3226" stop-opacity="0.22"/>
    </radialGradient>
    <filter id="rough" x="-8%" y="-8%" width="116%" height="116%">
      <feTurbulence type="fractalNoise" baseFrequency="0.013 0.021" numOctaves="2" seed="${index + 3}" result="noise"/>
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.4" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="${index + 7}" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 0.16  0 0 0 0 0.13  0 0 0 0 0.1  0 0 0 0.5 0"/>
    </filter>
  </defs>
  <rect width="${W}" height="${H}" fill="${paper}"/>
  <rect width="${W}" height="${H}" filter="url(#grain)" opacity="0.38"/>
  <rect width="${W}" height="${H}" fill="url(#paper)"/>
  <g fill="none" stroke="${ink}" stroke-linecap="round" stroke-linejoin="round">
    ${specks}
    ${marks}
    <g filter="url(#rough)">
      ${drawings[def.key]()}
    </g>
    <g stroke="${accent}" opacity="0.9">
      ${P("M 620 1002 L 760 1002", 2.2, 0.85)}
      ${P("M 664 1012 L 760 1012", 2.2, 0.85)}
    </g>
  </g>
</svg>`;
}

/* ------------------------------------------------------------------ */
/* Garment concept stills (dark, editorial)                            */
/* ------------------------------------------------------------------ */

const STILLS = [
  { key: "coat", fig: "CONCEPT STUDY 01", name: "FOLDED HORIZON", ground: "#7b5a3a", ink: "#f0ebe0", disc: [430, 520, 300] },
  { key: "dress", fig: "CONCEPT STUDY 02", name: "WEIGHT OF LIGHT", ground: "#3c4d46", ink: "#ece7dc", disc: [380, 540, 290] },
  { key: "knit", fig: "CONCEPT STUDY 03", name: "ORBIT KNIT", ground: "#5a5047", ink: "#f3eee4", disc: [420, 500, 310] },
];

function stillSvg(def, index) {
  const [cx, cy, rad] = def.disc;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1250" viewBox="0 0 1000 1250">
  <defs>
    <radialGradient id="bg" cx="50%" cy="42%" r="80%">
      <stop offset="0%" stop-color="#24231f"/>
      <stop offset="60%" stop-color="#151513"/>
      <stop offset="100%" stop-color="#0b0b0a"/>
    </radialGradient>
    <radialGradient id="disc" cx="40%" cy="34%" r="75%">
      <stop offset="0%" stop-color="${def.ground}" stop-opacity="0.98"/>
      <stop offset="100%" stop-color="${def.ground}" stop-opacity="0.35"/>
    </radialGradient>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feGaussianBlur stdDeviation="16"/>
    </filter>
    <filter id="rough" x="-8%" y="-8%" width="116%" height="116%">
      <feTurbulence type="fractalNoise" baseFrequency="0.011 0.018" numOctaves="2" seed="${index + 21}" result="noise"/>
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.6" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="grain" x="0" y="0" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="2" seed="${index + 5}" result="n"/>
      <feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 0.96  0 0 0 0 0.9  0 0 0 0.3 0"/>
    </filter>
  </defs>
  <rect width="1000" height="1250" fill="url(#bg)"/>
  <circle cx="${cx}" cy="${cy}" r="${rad + 26}" fill="${def.ground}" opacity="0.35" filter="url(#soft)"/>
  <circle cx="${cx}" cy="${cy}" r="${rad}" fill="url(#disc)"/>
  <g fill="none" stroke="${def.ink}" stroke-linecap="round" stroke-linejoin="round" transform="translate(100 92) scale(1.0)" opacity="0.94">
    <g filter="url(#rough)">
      ${drawings[def.key]()}
    </g>
  </g>
  <rect width="1000" height="1250" filter="url(#grain)" opacity="0.3"/>
  <rect x="38" y="38" width="924" height="1174" fill="none" stroke="${def.ink}" stroke-opacity="0.16" stroke-width="1.4"/>
</svg>`;
}

/* ------------------------------------------------------------------ */
/* Hero poster (shown while the 3D hero loads or if WebGL is missing)  */
/* ------------------------------------------------------------------ */

function heroPosterSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="1300" viewBox="0 0 1100 1300">
  <defs>
    <radialGradient id="bg" cx="50%" cy="40%" r="78%">
      <stop offset="0%" stop-color="#2a2824"/>
      <stop offset="62%" stop-color="#161614"/>
      <stop offset="100%" stop-color="#0b0b0a"/>
    </radialGradient>
    <radialGradient id="disc" cx="38%" cy="32%" r="78%">
      <stop offset="0%" stop-color="#8a6845"/>
      <stop offset="70%" stop-color="#5c513f"/>
      <stop offset="100%" stop-color="#3a342b"/>
    </radialGradient>
    <filter id="rough" x="-8%" y="-8%" width="116%" height="116%">
      <feTurbulence type="fractalNoise" baseFrequency="0.011 0.018" numOctaves="2" seed="9" result="noise"/>
      <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.2" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
  </defs>
  <rect width="1100" height="1300" fill="url(#bg)"/>
  <circle cx="560" cy="600" r="400" fill="url(#disc)"/>
  <circle cx="560" cy="600" r="400" fill="none" stroke="#efeae0" stroke-opacity="0.18" stroke-width="1.5"/>
  <g fill="none" stroke="#f1ece2" stroke-linecap="round" stroke-linejoin="round" transform="translate(170 80) scale(0.95)" opacity="0.95">
    <g filter="url(#rough)">${drawings.dress()}</g>
  </g>
</svg>`;
}

/* ------------------------------------------------------------------ */
/* Write files                                                         */
/* ------------------------------------------------------------------ */

await mkdir(OUT, { recursive: true });

for (let i = 0; i < SKETCHES.length; i++) {
  const n = String(i + 1).padStart(2, "0");
  const svg = sketchSvg(i);
  await sharp(Buffer.from(svg)).jpeg({ quality: 84, mozjpeg: true }).toFile(path.join(OUT, `sketch-${n}.jpg`));
  console.log(`sketch-${n}.jpg`);
}

for (let i = 0; i < STILLS.length; i++) {
  const n = String(i + 1).padStart(2, "0");
  const svg = stillSvg(STILLS[i], i);
  await sharp(Buffer.from(svg)).jpeg({ quality: 86, mozjpeg: true }).toFile(path.join(OUT, `garment-${n}.jpg`));
  console.log(`garment-${n}.jpg`);
}

await sharp(Buffer.from(heroPosterSvg())).jpeg({ quality: 82, mozjpeg: true }).toFile(path.join(OUT, "hero-poster.jpg"));
console.log("hero-poster.jpg");
