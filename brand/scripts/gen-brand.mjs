// Generates the MittiMotion brand SVGs: mark.svg, wordmark.svg, lockup.svg.
// The wordmark is stroke-based so every letter is an outline, not live text.
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..');
const S = 18; // stroke weight
const BASE = 70; // baseline
const X = 0; // x-height top
const MID = (BASE + X) / 2;
const R = 26; // 'o' radius: 26 + 9 = 35 outer, 35 + 35 = 70 tall
const AR = 17; // arch radius

const GLYPHS = {
  m: { w: 86, d: `M9 ${BASE} V${AR} A${AR} ${AR} 0 0 1 ${9 + 2 * AR} ${AR} V${BASE} M${9 + 2 * AR} ${AR} A${AR} ${AR} 0 0 1 ${9 + 4 * AR} ${AR} V${BASE}` },
  n: { w: 52, d: `M9 ${BASE} V${AR} A${AR} ${AR} 0 0 1 ${9 + 2 * AR} ${AR} V${BASE}` },
  o: { w: 70, circle: [35, MID, R] },
  i: { w: 18, d: `M9 ${BASE} V${X}`, dot: [0, -22, 9] },
  t: { w: 40, d: `M16 ${BASE} V-24`, bar: `M0 4 H40` },
};

const WORD = 'mittimotion';
const GAP = 18;
// Optical kerning: the m/o bowls sit further from the preceding stem than a
// straight-sided glyph would, so their pairs are tightened.
const ADJUST = { im: -7, io: -4, it: -2 };

function wordPaths(ox = 0) {
  let x = 9;
  const parts = [];
  const chars = [...WORD];
  for (let idx = 0; idx < chars.length; idx++) {
    const ch = chars[idx];
    const g = GLYPHS[ch];
    const t = `translate(${x - 9 + ox} 0)`;
    if (g.d) parts.push(`<path transform="${t}" d="${g.d}"/>`);
    if (g.circle) parts.push(`<circle transform="${t}" cx="${g.circle[0]}" cy="${g.circle[1]}" r="${g.circle[2]}"/>`);
    if (g.bar) parts.push(`<path transform="${t}" d="${g.bar}"/>`);
    if (g.dot) parts.push(`<circle fill="currentColor" stroke="none" cx="${x + g.dot[0] + ox}" cy="${g.dot[1]}" r="${g.dot[2]}"/>`);
    x += g.w + GAP + (ADJUST[ch + chars[idx + 1]] ?? 0);
  }
  return { body: parts.join(''), width: x - GAP + 9 };
}

const wm = wordPaths();
const wordmark = `<svg xmlns="http://www.w3.org/2000/svg" color="#111111" viewBox="0 -34 ${wm.width} 106" width="${wm.width}" height="106" role="img" aria-label="mittimotion">
  <g fill="none" stroke="currentColor" stroke-width="${S}" stroke-linecap="butt">${wm.body}</g>
</svg>
`;

const MARK = 'M10 6 L43 32 L10 58 Z M34 6 L56 6 L56 58 L34 58 L49 32 Z';
const mark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="MittiMotion">
  <path fill="#FF6A1A" fill-rule="evenodd" d="${MARK}"/>
</svg>
`;

// Lockup: 512-wide mark, optical gap of 72, wordmark scaled to 0.5 and centred
// in the 64-cell: translate(64+72, (64 - 112*0.5)/2)  scale(0.5).
const GAP_L = 72;
const LK_W = 64 + GAP_L + wm.width * 0.5;
const lockup = `<svg xmlns="http://www.w3.org/2000/svg" color="#111111" viewBox="0 0 ${LK_W} 64" width="${LK_W}" height="64" role="img" aria-label="MittiMotion">
  <path fill="#FF6A1A" fill-rule="evenodd" d="${MARK}"/>
  <g transform="translate(${64 + GAP_L} 4) scale(0.5)" >
    <g fill="none" stroke="currentColor" stroke-width="${S}">${wm.body}</g>
  </g>
</svg>
`;

writeFileSync(join(OUT, 'mark.svg'), mark);
writeFileSync(join(OUT, 'wordmark.svg'), wordmark);
writeFileSync(join(OUT, 'lockup.svg'), lockup);
console.log('wm', wm.width);
// Dark-surface lockup: white wordmark, same orange mark.
writeFileSync(join(OUT, 'lockup-dark.svg'), lockup
  .replace('color="#111111"', 'color="#FFFFFF"')
  .replace('aria-label="MittiMotion"', 'aria-label="MittiMotion" data-surface="dark"'));
