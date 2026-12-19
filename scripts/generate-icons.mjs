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

/**
 * True ink bounds of the M monogram, used to fit the adaptive-icon foreground
 * inside the 66dp safe zone. The 64-cell mark spans x 10..54, y 10..54.
 */
const GLYPH_BBOX = { x0: 10 / 64, x1: 54 / 64, y0: 10 / 64, y1: 54 / 64 };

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
 * The mark is two shapes and two colours: a solid M monogram in the ink colour
 * and one orange chip stamped into its lower counter. No gradient, no stroke.
 * Mirrored exactly by `src/ui/brand/BrandMark.tsx` and `brand/mark.svg`.
 */
const MARK_M = [
  [10, 54],
  [10, 10],
  [21, 10],
  [32, 26],
  [43, 10],
  [54, 10],
  [54, 54],
  [44, 54],
  [44, 32],
  [32, 46],
  [20, 32],
  [20, 54],
].map(([x, y]) => [x / 64, y / 64]);
const CHIP = { x: 23 / 64, y: 33 / 64, size: 18 / 64 };
const MARK_CX = 0.5;
const MARK_CY = 0.5;
const MARK_EXTENT = Math.max(GLYPH_BBOX.x1 - GLYPH_BBOX.x0, GLYPH_BBOX.y1 - GLYPH_BBOX.y0);
const MARK_SCALE_BADGE = 0.68 / MARK_EXTENT;
const MARK_ORANGE = [0xff, 0x6a, 0x1a];
/** The same monogram as an SVG path string in the 64-cell space. */
const MARK_M_PATH = 'M10 54 V10 H21 L32 26 L43 10 H54 V54 H44 V32 L32 46 L20 32 V54 Z';
/**
 * Ink colour of the M. Every raster sits on the obsidian badge or the obsidian
 * Android background layer, so the monogram is white and the chip is the only
 * colour — the same black-on-white inversion Vercel's mark uses.
 */
const MARK_INK = [0xff, 0xff, 0xff];

function inPolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Flat M monogram: white M on the obsidian badge, one orange chip in the counter. */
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

  // Map into the 64-cell mark space once; the badge scales it into its inner box.
  const mx = badge ? (ex - 0.5) / MARK_SCALE_BADGE + MARK_CX : ex;
  const my = badge ? (ey - 0.5) / MARK_SCALE_BADGE + MARK_CY : ey;

  if (inPolygon(mx, my, MARK_M)) {
    over(MARK_INK[0], MARK_INK[1], MARK_INK[2], 1);
  }
  if (
    mx >= CHIP.x &&
    mx <= CHIP.x + CHIP.size &&
    my >= CHIP.y &&
    my <= CHIP.y + CHIP.size
  ) {
    over(MARK_ORANGE[0], MARK_ORANGE[1], MARK_ORANGE[2], 1);
  }
  return [r, g, b, a];
}

/** @deprecated old glossy emblem shade kept only as a reference for tooling. */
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
  const s = (0.68 * 64) / 44;
  const tf = `translate(32 32) scale(${s.toFixed(4)}) translate(-32 -32)`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="MittiMotion">
  <rect width="64" height="64" rx="${((22 / 100) * 64).toFixed(2)}" fill="#0B0A09"/>
  <g transform="${tf}">
    <path fill="#FFFFFF" d="${MARK_M_PATH}"/>
    <rect fill="#FF6A1A" x="23" y="33" width="18" height="18"/>
  </g>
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
  const s = (0.611 * 108) / 44;
  const X = (x) => +(((x - 32) * s) + 54).toFixed(2);
  const Y = (y) => +(((y - 32) * s) + 54).toFixed(2);
  const R = (span) => +(span * s).toFixed(2);
  const inkColor = '#FFFFFFFF';
  const chipColor = mode === 'monochrome' ? '#FFFFFFFF' : '#FFFF6A1A';
  const mPath = MARK_M.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${X(x * 64)},${Y(y * 64)}`).join(' ') + ' Z';
  const chipPath =
    `M${X(23)},${Y(33)} h${R(18)} v${R(18)} h-${R(18)} Z`;
  const note =
    mode === 'monochrome'
      ? 'Monochrome layer for themed launcher icons: one alpha silhouette, tinted by Android.'
      : 'Two-colour foreground vector (same geometry as the raster mipmaps).';
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${note} Generated by scripts/generate-icons.mjs: do not edit by hand. -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="108dp"\n    android:height="108dp"\n    android:viewportWidth="108"\n    android:viewportHeight="108">\n    <path android:fillColor="${inkColor}" android:pathData="${mPath}"/>\n    <path android:fillColor="${chipColor}" android:pathData="${chipPath}"/>\n</vector>\n`;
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
