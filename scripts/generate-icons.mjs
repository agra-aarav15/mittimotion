#!/usr/bin/env node
/**
 * MittiMotion brand-asset generator — zero dependencies.
 *
 * The emblem is defined ONCE as scale-independent vector geometry (signed
 * distance functions in a 100x100 space) and rasterised here with supersampled
 * analytic coverage. `src/ui/brand/BrandMark.tsx` draws the identical geometry as
 * inline SVG, so the running app and every OS icon are the same mark.
 *
 * Emits:
 *   public/            favicon.svg, favicon-32x32.png, apple-touch-icon.png, icon-192/512.png
 *   build/             icon.png (512), icon.ico (16..256), icons/*.png (Linux)
 *   android res        mipmap-<density>/ic_launcher[_round|_foreground].png,
 *                      the splash PNGs, and the adaptive-icon layer vectors
 *
 * Pure Node (zlib + own PNG/ICO/BMP writers). No timestamps, no randomness:
 * running it twice produces byte-identical files.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// PNG encoder (8-bit RGBA, filter 0, deterministic deflate)
// ---------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(data.length + 12);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Encode straight (non-premultiplied) RGBA bytes as a PNG buffer. */
function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter type: none
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type: RGBA
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------------------
// ICO container: PNG frames for 128/256, classic 32bpp BMP frames below that
// ---------------------------------------------------------------------------

/** A 32bpp BITMAPINFOHEADER frame (bottom-up BGRA + required AND mask). */
function encodeBmpFrame(rgba, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // XOR image + AND mask
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16); // BI_RGB
  header.writeUInt32LE(size * size * 4, 20);
  const xor = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const src = ((size - 1 - y) * size + x) * 4;
      const dst = (y * size + x) * 4;
      xor[dst] = rgba[src + 2];
      xor[dst + 1] = rgba[src + 1];
      xor[dst + 2] = rgba[src];
      xor[dst + 3] = rgba[src + 3];
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  const andMask = Buffer.alloc(maskRow * size); // 1bpp, all "opaque"
  return Buffer.concat([header, xor, andMask]);
}

function encodeIco(frames) {
  const dir = Buffer.alloc(6 + frames.length * 16);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2); // type: icon
  dir.writeUInt16LE(frames.length, 4);
  let offset = dir.length;
  frames.forEach((frame, index) => {
    const entry = 6 + index * 16;
    const dim = frame.size >= 256 ? 0 : frame.size;
    dir[entry] = dim;
    dir[entry + 1] = dim;
    dir[entry + 2] = 0; // palette size
    dir[entry + 3] = 0; // reserved
    dir.writeUInt16LE(1, entry + 4); // planes
    dir.writeUInt16LE(32, entry + 6); // bits per pixel
    dir.writeUInt32LE(frame.data.length, entry + 8);
    dir.writeUInt32LE(offset, entry + 12);
    offset += frame.data.length;
  });
  return Buffer.concat([dir, ...frames.map((frame) => frame.data)]);
}

// ---------------------------------------------------------------------------
// Geometry: signed distance fields in the 100x100 emblem space (units / 100)
// ---------------------------------------------------------------------------

const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
const mix = (a, b, t) => a + (b - a) * t;

function sdRoundRect(px, py, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(px - cx) - (halfW - radius);
  const qy = Math.abs(py - cy) - (halfH - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  return outside + Math.min(Math.max(qx, qy), 0) - radius;
}

function sdCircle(px, py, cx, cy, radius) {
  return Math.hypot(px - cx, py - cy) - radius;
}

/** Convex hull of two circles: a bar that tapers from radius a to radius b. */
function sdTaperedBar(px, py, ax, ay, bx, by, ra, rb) {
  const vx = bx - ax;
  const vy = by - ay;
  const lengthSq = vx * vx + vy * vy;
  const t = lengthSq === 0 ? 0 : clamp01(((px - ax) * vx + (py - ay) * vy) / lengthSq);
  const radius = mix(ra, rb, t);
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t)) - radius;
}

/** Distance to a convex polygon; negative inside. Works for either winding. */
function sdConvexPoly(px, py, points) {
  const centroidX = points.reduce((sum, p) => sum + p[0], 0) / points.length;
  const centroidY = points.reduce((sum, p) => sum + p[1], 0) / points.length;
  let distance = -Infinity;
  for (let i = 0; i < points.length; i += 1) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % points.length];
    const ex = bx - ax;
    const ey = by - ay;
    const length = Math.hypot(ex, ey) || 1;
    let nx = ey / length;
    let ny = -ex / length;
    if ((centroidX - ax) * nx + (centroidY - ay) * ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    distance = Math.max(distance, (px - ax) * nx + (py - ay) * ny);
  }
  return distance;
}

// ---------------------------------------------------------------------------
// Palette (must match src/ui/brand/BrandMark.tsx)
// ---------------------------------------------------------------------------

const BEVEL = [
  [0x0b, 0x0a, 0x09],
  [0x10, 0x0e, 0x0c],
  [0x17, 0x14, 0x12],
];
const TRAIL_GRADIENT = [
  { at: 0, rgb: [0xff, 0x6a, 0x1a], alpha: 1 },
  { at: 0.55, rgb: [0xe0, 0x7a, 0x4f], alpha: 1 },
  { at: 1, rgb: [0xf3, 0xa2, 0x6d], alpha: 1 },
];
const GLYPH_GRADIENT = [
  { at: 0, rgb: [0xff, 0xfd, 0xf9], alpha: 1 },
  { at: 0.62, rgb: [0xff, 0xf6, 0xed], alpha: 1 },
  { at: 1, rgb: [0xef, 0xe4, 0xd6], alpha: 1 },
];
const RIM_GRADIENT = [
  { at: 0, rgb: [0xff, 0x8a, 0x4c], alpha: 0.28 },
  { at: 0.52, rgb: [0xff, 0x8a, 0x4c], alpha: 0.06 },
  { at: 1, rgb: [0x26, 0x21, 0x1d], alpha: 1 },
];
const SPARK = [0xff, 0xfd, 0xf9];
/** Four-point sparkle: hub plus one tip per axis, tapered to a point. */
const SPARK_CENTER = [0.775, 0.245];
const SPARK_TIPS = [
  [0.833, 0.245],
  [0.717, 0.245],
  [0.775, 0.303],
  [0.775, 0.187],
];
const OBSIDIAN = [0x12, 0x10, 0x0e];

/** Multi-stop gradient lookup: returns [r, g, b, alpha]. */
function sampleGradient(stops, t) {
  const clamped = clamp01(t);
  for (let i = 0; i < stops.length - 1; i += 1) {
    const a = stops[i];
    const b = stops[i + 1];
    if (clamped <= b.at) {
      const span = b.at - a.at || 1;
      const k = (clamped - a.at) / span;
      return [
        mix(a.rgb[0], b.rgb[0], k),
        mix(a.rgb[1], b.rgb[1], k),
        mix(a.rgb[2], b.rgb[2], k),
        mix(a.alpha, b.alpha, k),
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last.rgb[0], last.rgb[1], last.rgb[2], last.alpha];
}

// ---------------------------------------------------------------------------
// The emblem, as one shade function over emblem-space coordinates
// ---------------------------------------------------------------------------

const BADGE_RADIUS = 0.22;
const RIM_HALF = 0.011;
const SLOT = { x: 0.51, width: 0.034, y: 0.18, height: 0.64, radius: 0.017 };
const PLAY_POINTS = [
  [0.435, 0.265],
  [0.435, 0.735],
  [0.82, 0.5],
];
/**
 * True ink bounds of trails + glyph + sparkle, used to fit the adaptive-icon
 * foreground inside the 66dp safe zone. The widest ink is the middle trail on the
 * left and the sparkle tip on the right; the tallest is the sparkle.
 */
const GLYPH_BBOX = { x0: 10 / 64, x1: 56 / 64, y0: 6 / 64, y1: 58 / 64 };

/** Where the emblem sits inside an adaptive-icon (108dp) layer. */
function glyphTransform() {
  const scale =
    0.611 / Math.max(GLYPH_BBOX.x1 - GLYPH_BBOX.x0, GLYPH_BBOX.y1 - GLYPH_BBOX.y0);
  return {
    scale,
    centerX: (GLYPH_BBOX.x0 + GLYPH_BBOX.x1) / 2,
    centerY: (GLYPH_BBOX.y0 + GLYPH_BBOX.y1) / 2,
  };
}

/**
 * Shade one point of the emblem.
 *
 * Detail ladder (mirrored by BrandMark.tsx so the SVG and the rasters match):
 *   full    (>= 26px) trails + twin bars + slotted play apex + sparkle
 *   compact (<  26px) trails + solid play apex: the slot is sub-pixel, and the
 *                     bars unioned with the triangle at that size read as a slab
 */
const MARK_TRI = [
  [10 / 64, 6 / 64],
  [43 / 64, 32 / 64],
  [10 / 64, 58 / 64],
];
const MARK_BLOCK = [
  [34 / 64, 6 / 64],
  [56 / 64, 6 / 64],
  [56 / 64, 58 / 64],
  [34 / 64, 58 / 64],
  [49 / 64, 32 / 64],
];
const MARK_CX = 33 / 64;
const MARK_CY = 0.5;
const MARK_EXTENT = Math.max(46 / 64, 52 / 64);
const MARK_SCALE_BADGE = 0.68 / MARK_EXTENT;
const MARK_ORANGE = [0xff, 0x6a, 0x1a];

function inPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Flat split-play mark: orange play triangle + notched pause/play block. */
function shadeEmblem(ex, ey, opts) {
  const { badge, round } = opts;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;

  const over = (cr, cg, cb, ca) => {
    if (ca <= 0) return;
    const outA = ca + a * (1 - ca);
    if (outA <= 0) return;
    r = (cr * ca + r * a * (1 - ca)) / outA;
    g = (cg * ca + g * a * (1 - ca)) / outA;
    b = (cb * ca + b * a * (1 - ca)) / outA;
    a = outA;
  };

  if (badge) {
    const badgeSd = round
      ? sdCircle(ex, ey, 0.5, 0.5, 0.5)
      : sdRoundRect(ex, ey, 0.5, 0.5, 0.5, 0.5, BADGE_RADIUS);
    if (badgeSd <= 0) {
      const bevel = sampleGradient(
        BEVEL.map((rgb, index) => ({ at: index / (BEVEL.length - 1), rgb, alpha: 1 })),
        ey,
      );
      over(bevel[0], bevel[1], bevel[2], 1);
    }
  }

  const mx = badge ? (ex - 0.5) / MARK_SCALE_BADGE + MARK_CX : ex;
  const my = badge ? (ey - 0.5) / MARK_SCALE_BADGE + MARK_CY : ey;
  if (inPolygon(mx, my, MARK_TRI) || inPolygon(mx, my, MARK_BLOCK)) {
    over(MARK_ORANGE[0], MARK_ORANGE[1], MARK_ORANGE[2], 1);
  }
  return [r, g, b, a];
}

/** @deprecated old glossy emblem shade kept only as a reference for tooling. */
function shadeEmblemLegacy(ex, ey, opts) {
  const { badge, round, tier } = opts;
  const full = tier === 'full';
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;

  const over = (cr, cg, cb, ca) => {
    if (ca <= 0) return;
    const outA = ca + a * (1 - ca);
    if (outA <= 0) return;
    r = (cr * ca + r * a * (1 - ca)) / outA;
    g = (cg * ca + g * a * (1 - ca)) / outA;
    b = (cb * ca + b * a * (1 - ca)) / outA;
    a = outA;
  };

  if (badge) {
    const badgeSd = round
      ? sdCircle(ex, ey, 0.5, 0.5, 0.5)
      : sdRoundRect(ex, ey, 0.5, 0.5, 0.5, 0.5, BADGE_RADIUS);
    if (badgeSd <= 0) {
      const bevel = sampleGradient(
        BEVEL.map((rgb, index) => ({ at: index / (BEVEL.length - 1), rgb, alpha: 1 })),
        ey,
      );
      over(bevel[0], bevel[1], bevel[2], 1);
      // Glass gloss, top-left biased.
      const glossDistance = Math.hypot(ex - 0.32, ey - 0.2) / 0.66;
      const gloss =
        glossDistance >= 1
          ? 0
          : glossDistance <= 0.6
            ? mix(0.16, 0.035, glossDistance / 0.6)
            : mix(0.035, 0, (glossDistance - 0.6) / 0.4);
      over(0xff, 0xf6, 0xed, gloss);
      // Inner specular rim along the edge only.
      if (Math.abs(badgeSd) <= RIM_HALF) {
        const rim = sampleGradient(RIM_GRADIENT, (ex + ey) / 2);
        over(rim[0], rim[1], rim[2], rim[3]);
      }
    }
  }

  // Trails: thick at the motion origin, tapering toward the glyph, staggered.
  const trailStart = 0.11;
  const trailSpan = 0.265;
  const trailColor = sampleGradient(TRAIL_GRADIENT, (ex - trailStart) / trailSpan);
  const trailGrow = full ? 0 : 0.008;
  const trails = [
    [0.13, 0.31, 0.335, 0.31, 0.052 + trailGrow, 0.023 + trailGrow],
    [0.11, 0.5, 0.375, 0.5, 0.06 + trailGrow, 0.027 + trailGrow],
    [0.13, 0.69, 0.335, 0.69, 0.052 + trailGrow, 0.023 + trailGrow],
  ];
  for (const [ax, ay, bx, by, ra, rb] of trails) {
    if (sdTaperedBar(ex, ey, ax, ay, bx, by, ra, rb) <= 0) {
      over(trailColor[0], trailColor[1], trailColor[2], 1);
      break;
    }
  }

  // Glyph: play apex minus the negative-space slot, unioned with twin pause bars.
  const glyphT = (ex * 0.4 + ey * 0.6 - 0.26) / 0.48;
  const glyph = sampleGradient(GLYPH_GRADIENT, glyphT);
  const barOne = sdRoundRect(ex, ey, 0.473, 0.5, 0.038, 0.24, 0.026);
  const barTwo = sdRoundRect(ex, ey, 0.582, 0.5, 0.038, 0.24, 0.026);
  const triangle = sdConvexPoly(ex, ey, PLAY_POINTS);
  let glyphSd = full ? Math.min(barOne, barTwo, triangle) : triangle;
  if (full) {
    const slotSd = sdRoundRect(
      ex,
      ey,
      SLOT.x + SLOT.width / 2,
      SLOT.y + SLOT.height / 2,
      SLOT.width / 2,
      SLOT.height / 2,
      SLOT.radius,
    );
    glyphSd = Math.max(glyphSd, -slotSd);
  }
  if (glyphSd <= 0) over(glyph[0], glyph[1], glyph[2], glyph[3]);

  if (full) {
    // Kinetic sparkle: a four-point star above the apex.
    for (const [bx, by] of SPARK_TIPS) {
      if (sdTaperedBar(ex, ey, SPARK_CENTER[0], SPARK_CENTER[1], bx, by, 0.013, 0.0025) <= 0) {
        over(SPARK[0], SPARK[1], SPARK[2], 0.95);
        break;
      }
    }
  }

  return [r, g, b, a];
}

// ---------------------------------------------------------------------------
// Rasteriser
// ---------------------------------------------------------------------------

/**
 * Rasterise the emblem into a straight-RGBA buffer.
 *
 * @param {number} size square canvas size in pixels
 * @param {object} options
 * @param {'squircle'|'round'|'glyph'} [options.shape]
 * @param {[number,number,number]|null} [options.background] opaque fill behind the mark
 * @param {number} [options.supersample]
 */
function renderEmblem(size, options = {}) {
  const { shape = 'squircle', background = null, supersample } = options;
  const glyphOnly = shape === 'glyph';
  const round = shape === 'round';
  // Detail ladder: the slot, the twin bars and the sparkle all turn to mud below
  // ~26px, where the solid play apex alone reads best. BrandMark.tsx mirrors this.
  const tier = size >= 26 ? 'full' : 'compact';
  const { scale, centerX, centerY } = glyphOnly
    ? glyphTransform()
    : { scale: 1, centerX: 0.5, centerY: 0.5 };
  const ss = supersample ?? (size > 256 ? 2 : 3);
  const samples = ss * ss;
  const rgba = new Uint8ClampedArray(size * size * 4);
  const opts = { badge: !glyphOnly, round, tier };

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let pr = 0;
      let pg = 0;
      let pb = 0;
      let pa = 0;
      for (let sy = 0; sy < ss; sy += 1) {
        for (let sx = 0; sx < ss; sx += 1) {
          const ux = (x + (sx + 0.5) / ss) / size;
          const uy = (y + (sy + 0.5) / ss) / size;
          const ex = (ux - 0.5) / scale + centerX;
          const ey = (uy - 0.5) / scale + centerY;
          const [cr, cg, cb, ca] = shadeEmblem(ex, ey, opts);
          pr += cr * ca;
          pg += cg * ca;
          pb += cb * ca;
          pa += ca;
        }
      }
      const alpha = pa / samples;
      const index = (y * size + x) * 4;
      if (alpha <= 0.0005) {
        if (background) {
          rgba[index] = background[0];
          rgba[index + 1] = background[1];
          rgba[index + 2] = background[2];
          rgba[index + 3] = 255;
        }
        continue;
      }
      const r = pr / pa;
      const g = pg / pa;
      const b = pb / pa;
      if (background) {
        rgba[index] = Math.round(mix(background[0], r, alpha));
        rgba[index + 1] = Math.round(mix(background[1], g, alpha));
        rgba[index + 2] = Math.round(mix(background[2], b, alpha));
        rgba[index + 3] = 255;
      } else {
        rgba[index] = Math.round(r);
        rgba[index + 1] = Math.round(g);
        rgba[index + 2] = Math.round(b);
        rgba[index + 3] = Math.round(alpha * 255);
      }
    }
  }
  return rgba;
}

/**
 * A launcher splash: flat obsidian everywhere, one crisp emblem centred. Only the
 * emblem's box is supersampled, so a 1920x1280 frame stays fast.
 */
function renderSplash(width, height, markSize) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = OBSIDIAN[0];
    rgba[i * 4 + 1] = OBSIDIAN[1];
    rgba[i * 4 + 2] = OBSIDIAN[2];
    rgba[i * 4 + 3] = 255;
  }
  const emblem = renderEmblem(markSize, { shape: 'glyph', supersample: 2 });
  const left = Math.floor((width - markSize) / 2);
  const top = Math.floor((height - markSize) / 2);
  for (let y = 0; y < markSize; y += 1) {
    const ty = top + y;
    if (ty < 0 || ty >= height) continue;
    for (let x = 0; x < markSize; x += 1) {
      const tx = left + x;
      if (tx < 0 || tx >= width) continue;
      const src = (y * markSize + x) * 4;
      const alpha = emblem[src + 3] / 255;
      if (alpha <= 0) continue;
      const dst = (ty * width + tx) * 4;
      rgba[dst] = Math.round(mix(rgba[dst], emblem[src], alpha));
      rgba[dst + 1] = Math.round(mix(rgba[dst + 1], emblem[src + 1], alpha));
      rgba[dst + 2] = Math.round(mix(rgba[dst + 2], emblem[src + 2], alpha));
    }
  }
  return rgba;
}

// ---------------------------------------------------------------------------
// The same emblem as standalone SVG (public/favicon.svg)
// ---------------------------------------------------------------------------

function taperedBarPath(ax, ay, bx, by, ra, rb) {
  return [
    `M${ax} ${ay - ra}`,
    `L${bx} ${by - rb}`,
    `A${rb} ${rb} 0 0 1 ${bx} ${by + rb}`,
    `L${ax} ${ay + ra}`,
    `A${ra} ${ra} 0 0 1 ${ax} ${ay - ra}Z`,
  ].join(' ');
}

function emblemSvg() {
  const rx = (22 / 100) * 64;
  const s = (0.68 * 64) / 52;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="MittiMotion">
  <rect width="64" height="64" rx="${rx.toFixed(2)}" fill="#0B0A09"/>
  <path fill="#FF6A1A" fill-rule="evenodd" transform="translate(32 32) scale(${s.toFixed(4)}) translate(-33 -32)" d="M10 6 L43 32 L10 58 Z M34 6 L56 6 L56 58 L34 58 L49 32 Z"/>
</svg>
`;
}

function emblemSvgLegacy() {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" role="img" aria-label="MittiMotion">
  <defs>
    <linearGradient id="bevel" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#0b0a09"/><stop offset="0.58" stop-color="#100e0c"/><stop offset="1" stop-color="#171412"/>
    </linearGradient>
    <linearGradient id="trail" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#ff6a1a"/><stop offset="0.55" stop-color="#e07a4f"/><stop offset="1" stop-color="#f3a26d"/>
    </linearGradient>
    <linearGradient id="glyph" x1="0.1" y1="0" x2="0.5" y2="1">
      <stop offset="0" stop-color="#fffdf9"/><stop offset="0.62" stop-color="#fff6ed"/><stop offset="1" stop-color="#efe4d6"/>
    </linearGradient>
    <linearGradient id="rim" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#ff8a4c" stop-opacity="0.28"/><stop offset="0.52" stop-color="#ff8a4c" stop-opacity="0.06"/><stop offset="1" stop-color="#26211d"/>
    </linearGradient>
    <radialGradient id="gloss" cx="0.32" cy="0.2" r="0.66">
      <stop offset="0" stop-color="#fff6ed" stop-opacity="0.16"/><stop offset="0.6" stop-color="#fff6ed" stop-opacity="0.035"/><stop offset="1" stop-color="#fff6ed" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="badge"><rect x="0" y="0" width="100" height="100" rx="22"/></clipPath>
    <mask id="cut"><rect x="0" y="0" width="100" height="100" fill="#fff"/><rect x="51" y="18" width="3.4" height="64" rx="1.7" fill="#000"/></mask>
  </defs>
  <rect x="0" y="0" width="100" height="100" rx="22" fill="url(#bevel)"/>
  <g clip-path="url(#badge)"><ellipse cx="30" cy="17" rx="48" ry="34" fill="url(#gloss)"/></g>
  <rect x="1.1" y="1.1" width="97.8" height="97.8" rx="21" fill="none" stroke="url(#rim)" stroke-width="2.2"/>
  <path d="${taperedBarPath(13, 31, 33.5, 31, 5.2, 2.3)}" fill="url(#trail)"/>
  <path d="${taperedBarPath(11, 50, 37.5, 50, 6, 2.7)}" fill="url(#trail)"/>
  <path d="${taperedBarPath(13, 69, 33.5, 69, 5.2, 2.3)}" fill="url(#trail)"/>
  <g mask="url(#cut)"><polygon points="43.5,26.5 43.5,73.5 82,50" fill="url(#glyph)"/></g>
  <g fill="url(#glyph)"><rect x="43.5" y="26" width="7.6" height="48" rx="2.6"/><rect x="54.4" y="26" width="7.6" height="48" rx="2.6"/></g>
  <g fill="#fffdf9" opacity="0.95">${SPARK_TIPS.map(([bx, by]) =>
    `<path d="${taperedBarPath(
      SPARK_CENTER[0] * 100,
      SPARK_CENTER[1] * 100,
      bx * 100,
      by * 100,
      1.3,
      0.26,
    )}"/>`,
  ).join('')}</g>
</svg>
`;
}

// ---------------------------------------------------------------------------
// Android adaptive-icon layers (vectors, same geometry, same fit)
// ---------------------------------------------------------------------------

/**
 * The adaptive-icon layers as Android vectors. Same geometry as `emblemSvg` and
 * the same scale/centre transform as the raster foregrounds, so the themed
 * (monochrome) launcher icon is the identical mark, and it stays inside the
 * 66dp safe zone where the system mask can never clip it.
 *
 * @param {'monochrome'|'brand'} mode
 */
function adaptiveVectorXml(mode) {
  const target = 0.611 * 108;
  const s = target / 52;
  const X = (x) => +(((x - 33) * s) + 54).toFixed(2);
  const Y = (y) => +(((y - 32) * s) + 54).toFixed(2);
  const color = mode === 'monochrome' ? '#FFFFFFFF' : '#FFFF6A1A';
  const data = [
    `M${X(10)},${Y(6)} L${X(43)},${Y(32)} L${X(10)},${Y(58)} Z`,
    `M${X(34)},${Y(6)} L${X(56)},${Y(6)} L${X(56)},${Y(58)} L${X(34)},${Y(58)} L${X(49)},${Y(32)} Z`,
  ].join(' ');
  const note =
    mode === 'monochrome'
      ? 'Monochrome layer for themed launcher icons: one alpha silhouette, tinted by Android.'
      : 'Brand-colour foreground vector (same geometry as the raster mipmaps).';
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${note} Generated by scripts/generate-icons.mjs: do not edit by hand. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="108dp"\n    android:height="108dp"\n    android:viewportWidth="108"\n    android:viewportHeight="108">\n    <path android:fillColor="${color}" android:fillType="evenOdd" android:pathData="${data}"/>\n</vector>\n`;
}

function adaptiveVectorXmlLegacy(mode) {
  const { scale, centerX, centerY } = glyphTransform();
  /** emblem 100-unit space -> dp on the 108dp layer */
  const X = (x) => +(((x / 100 - centerX) * scale + 0.5) * 108).toFixed(2);
  const Y = (y) => +(((y / 100 - centerY) * scale + 0.5) * 108).toFixed(2);
  const R = (r) => +(r * scale * 1.08).toFixed(2);

  const tapered = (ax, ay, bx, by, ra, rb) =>
    [
      `M${X(ax)},${Y(ay - ra)}`,
      `L${X(bx)},${Y(by - rb)}`,
      `A${R(rb)},${R(rb)} 0 0 1 ${X(bx)},${Y(by + rb)}`,
      `L${X(ax)},${Y(ay + ra)}`,
      `A${R(ra)},${R(ra)} 0 0 1 ${X(ax)},${Y(ay - ra)}`,
      'Z',
    ].join('');

  const trailColor = mode === 'monochrome' ? '#FFFFFFFF' : '#FFFF6A1A';
  const glyphColor = mode === 'monochrome' ? '#FFFFFFFF' : '#FFFFF6ED';
  const sparkColor = mode === 'monochrome' ? '#FFFFFFFF' : '#FFFFFDF9';

  const paths = [];
  const path = (fill, data, extra = '') =>
    paths.push(`    <path android:fillColor="${fill}"${extra} android:pathData="${data}"/>`);

  for (const trail of [
    [13, 31, 33.5, 31, 5.2, 2.3],
    [11, 50, 37.5, 50, 6, 2.7],
    [13, 69, 33.5, 69, 5.2, 2.3],
  ]) {
    path(trailColor, tapered(...trail));
  }

  // Play apex with the negative-space slot punched out, then the twin pause bars.
  path(
    glyphColor,
    [
      `M${X(43.5)},${Y(26.5)}`,
      `L${X(43.5)},${Y(73.5)}`,
      `L${X(82)},${Y(50)}`,
      'Z',
      `M${X(51)},${Y(18)}h${R(3.4)}v${R(64)}h-${R(3.4)}Z`,
    ].join(''),
    ' android:fillType="evenOdd"',
  );
  path(glyphColor, `M${X(43.5)},${Y(26)}h${R(7.6)}v${R(48)}h-${R(7.6)}Z`);
  path(glyphColor, `M${X(54.4)},${Y(26)}h${R(7.6)}v${R(48)}h-${R(7.6)}Z`);

  for (const [bx, by] of SPARK_TIPS) {
    path(
      sparkColor,
      tapered(SPARK_CENTER[0] * 100, SPARK_CENTER[1] * 100, bx * 100, by * 100, 1.3, 0.26),
    );
  }

  const note =
    mode === 'monochrome'
      ? 'Monochrome layer for themed launcher icons: one alpha silhouette, tinted by Android.'
      : 'Brand-colour foreground vector (same geometry as the raster mipmaps).';
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- ${note} Generated by scripts/generate-icons.mjs: do not edit by hand. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
${paths.join('\n')}
</vector>
`;
}

/**
 * Flat obsidian backdrop for the adaptive-icon background layer (the launcher
 * reads `@color/ic_launcher_background`, this keeps the drawable in step).
 */
function adaptiveBackgroundXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Obsidian ground for the launcher icon. Generated by scripts/generate-icons.mjs. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#FF0F0E0D" android:pathData="M0,0h108v108h-108Z"/>
</vector>
`;
}

// ---------------------------------------------------------------------------
// Output plan
// ---------------------------------------------------------------------------

const ANDROID_RES = 'android/app/src/main/res';
const DENSITIES = [
  { name: 'mdpi', icon: 48, foreground: 108 },
  { name: 'hdpi', icon: 72, foreground: 162 },
  { name: 'xhdpi', icon: 96, foreground: 216 },
  { name: 'xxhdpi', icon: 144, foreground: 324 },
  { name: 'xxxhdpi', icon: 192, foreground: 432 },
];
const SPLASHES = [
  [`${ANDROID_RES}/drawable/splash.png`, 480, 320],
  [`${ANDROID_RES}/drawable-port-mdpi/splash.png`, 320, 480],
  [`${ANDROID_RES}/drawable-port-hdpi/splash.png`, 480, 800],
  [`${ANDROID_RES}/drawable-port-xhdpi/splash.png`, 720, 1280],
  [`${ANDROID_RES}/drawable-port-xxhdpi/splash.png`, 960, 1600],
  [`${ANDROID_RES}/drawable-port-xxxhdpi/splash.png`, 1280, 1920],
  [`${ANDROID_RES}/drawable-land-mdpi/splash.png`, 480, 320],
  [`${ANDROID_RES}/drawable-land-hdpi/splash.png`, 800, 480],
  [`${ANDROID_RES}/drawable-land-xhdpi/splash.png`, 1280, 720],
  [`${ANDROID_RES}/drawable-land-xxhdpi/splash.png`, 1600, 960],
  [`${ANDROID_RES}/drawable-land-xxxhdpi/splash.png`, 1920, 1280],
];
const LINUX_ICONS = [16, 32, 48, 64, 128, 256, 512];

function write(relativePath, data) {
  const target = join(ROOT, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
  return { path: relativePath, bytes: data.length };
}

/** A PNG for a square icon of the given shape. */
function squarePng(size, shape, options = {}) {
  return encodePng(size, size, renderEmblem(size, { shape, ...options }));
}

function main() {
  const written = [];

  // ---- web ---------------------------------------------------------------
  written.push(write('public/favicon.svg', Buffer.from(emblemSvg(), 'utf8')));
  written.push(write('public/favicon-32x32.png', squarePng(32, 'squircle')));
  written.push(write('public/apple-touch-icon.png', squarePng(180, 'squircle')));
  written.push(write('public/icon-192.png', squarePng(192, 'squircle')));
  written.push(write('public/icon-512.png', squarePng(512, 'squircle')));

  // ---- windows / linux electron -----------------------------------------
  const icon512 = squarePng(512, 'squircle');
  written.push(write('build/icon.png', icon512));

  const icoFrames = [16, 24, 32, 48, 64, 128, 256].map((size) => {
    const rgba = renderEmblem(size, { shape: 'squircle' });
    // PNG frames keep big sizes small; classic BMP frames are the most
    // compatible choice for the small shell sizes.
    const data = size >= 128 ? encodePng(size, size, rgba) : encodeBmpFrame(rgba, size);
    return { size, data };
  });
  written.push(write('build/icon.ico', encodeIco(icoFrames)));

  for (const size of LINUX_ICONS) {
    written.push(write(`build/icons/${size}x${size}.png`, squarePng(size, 'squircle')));
  }

  // ---- android -----------------------------------------------------------
  for (const density of DENSITIES) {
    const dir = `${ANDROID_RES}/mipmap-${density.name}`;
    written.push(write(`${dir}/ic_launcher.png`, squarePng(density.icon, 'squircle')));
    written.push(write(`${dir}/ic_launcher_round.png`, squarePng(density.icon, 'round')));
    written.push(
      write(
        `${dir}/ic_launcher_foreground.png`,
        squarePng(density.foreground, 'glyph', { background: null }),
      ),
    );
  }

  for (const [path, width, height] of SPLASHES) {
    const mark = Math.round(Math.min(width, height) * 0.3);
    written.push(write(path, encodePng(width, height, renderSplash(width, height, mark))));
  }

  // Adaptive-icon vectors: the themed layer plus a brand-colour foreground.
  written.push(
    write(
      `${ANDROID_RES}/drawable/ic_launcher_background.xml`,
      Buffer.from(adaptiveBackgroundXml(), 'utf8'),
    ),
  );
  written.push(
    write(
      `${ANDROID_RES}/drawable/ic_launcher_monochrome.xml`,
      Buffer.from(adaptiveVectorXml('monochrome'), 'utf8'),
    ),
  );
  written.push(
    write(
      `${ANDROID_RES}/drawable-v24/ic_launcher_foreground.xml`,
      Buffer.from(adaptiveVectorXml('brand'), 'utf8'),
    ),
  );

  // ---- self-check + report ----------------------------------------------
  let failures = 0;
  const isPng = (buffer) => buffer.subarray(0, 8).equals(PNG_SIGNATURE);
  const isIco = (buffer) => buffer.readUInt16LE(0) === 0 && buffer.readUInt16LE(2) === 1;
  const isSvg = (buffer) => buffer.subarray(0, 5).toString('utf8') === '<svg ';
  const isXml = (buffer) => buffer.subarray(0, 5).toString('utf8') === '<?xml';

  console.log('MittiMotion brand assets (inline emblem, deterministic build)\n');
  for (const entry of written) {
    const head = readFileSync(join(ROOT, entry.path)).subarray(0, 16);
    const ok = entry.path.endsWith('.svg')
      ? isSvg(head)
      : entry.path.endsWith('.ico')
        ? isIco(head)
        : entry.path.endsWith('.xml')
          ? isXml(head)
          : isPng(head);
    if (!ok) failures += 1;
    console.log(`${ok ? 'ok  ' : 'BAD '} ${entry.path.padEnd(72)} ${String(entry.bytes).padStart(8)} B`);
  }
  console.log(`\n${written.length} files, ${failures} header failures`);
  if (failures > 0) process.exitCode = 1;
}

// Generate only when executed directly (`node scripts/generate-icons.mjs`), so
// the rasteriser can also be imported by verification tooling.
const invokedDirectly =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase();
if (invokedDirectly) main();

export {
  adaptiveVectorXml,
  emblemSvg,
  encodePng,
  main,
  renderEmblem,
  renderSplash,
  shadeEmblem,
};
