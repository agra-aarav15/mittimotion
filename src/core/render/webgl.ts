/**
 * Pooled headless WebGL2 shader FX runner with zero-DOM safety.
 *
 * When a browser / Electron / Android WebView host exposes WebGL2, clip effects
 * execute as GPU fragment shaders on a pooled OffscreenCanvas / HTMLCanvasElement
 * and composite back onto the clip layer. When WebGL2 is unavailable (Node/Vitest
 * or software-only hosts), `isWebGl2Available()` returns `false` cleanly so
 * `effects.ts` uses its deterministic pixel-buffer / Canvas2D fallbacks.
 */
import type { EffectId } from '../types';
import { clamp, clamp01 } from '../util';
import type { ScratchContext } from './canvas';

export interface WebGlEffectRunOptions {
  amount: number;
  params: Record<string, number | string | boolean>;
  timeSec: number;
  seed: number;
}

interface WebGlPool {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  texture: WebGLTexture;
  programs: Map<EffectId, WebGLProgram>;
}

const VERTEX_SHADER_SRC = `#version 300 es
precision highp float;
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAGMENT_HEADER = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
uniform vec2 u_resolution;
uniform float u_amount;
uniform float u_time;
uniform float u_seed;
uniform vec4 u_params;
uniform vec3 u_colorA;
uniform vec3 u_colorB;
in vec2 v_uv;
out vec4 outColor;

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21) + u_seed * 0.0013);
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
`;

const FRAGMENT_SHADERS: Record<EffectId, string> = {
  blur: `${FRAGMENT_HEADER}
void main() {
  vec2 px = 1.0 / max(u_resolution, vec2(1.0));
  float r = max(0.5, u_params.x);
  vec4 sum = vec4(0.0);
  float wsum = 0.0;
  for (int x = -3; x <= 3; x++) {
    for (int y = -3; y <= 3; y++) {
      float w = exp(-0.18 * float(x * x + y * y));
      vec2 uv = clamp(v_uv + vec2(float(x), float(y)) * px * (r / 3.0), 0.0, 1.0);
      sum += texture(u_tex, uv) * w;
      wsum += w;
    }
  }
  outColor = sum / max(wsum, 0.0001);
}`,

  sharpen: `${FRAGMENT_HEADER}
void main() {
  vec2 px = 1.0 / max(u_resolution, vec2(1.0));
  vec4 c = texture(u_tex, v_uv);
  vec3 n = texture(u_tex, clamp(v_uv + vec2(0.0, -px.y), 0.0, 1.0)).rgb;
  vec3 s = texture(u_tex, clamp(v_uv + vec2(0.0,  px.y), 0.0, 1.0)).rgb;
  vec3 e = texture(u_tex, clamp(v_uv + vec2( px.x, 0.0), 0.0, 1.0)).rgb;
  vec3 w = texture(u_tex, clamp(v_uv + vec2(-px.x, 0.0), 0.0, 1.0)).rgb;
  float k = u_params.x;
  vec3 sharp = c.rgb * (1.0 + 4.0 * k) - k * (n + s + e + w);
  outColor = vec4(clamp(sharp, 0.0, 1.0), c.a);
}`,

  glow: `${FRAGMENT_HEADER}
void main() {
  vec2 px = 1.0 / max(u_resolution, vec2(1.0));
  vec4 base = texture(u_tex, v_uv);
  float r = max(1.0, u_params.x);
  vec3 halo = vec3(0.0);
  float wsum = 0.0;
  for (int x = -3; x <= 3; x++) {
    for (int y = -3; y <= 3; y++) {
      float w = exp(-0.16 * float(x * x + y * y));
      vec3 s = texture(u_tex, clamp(v_uv + vec2(float(x), float(y)) * px * (r / 3.0), 0.0, 1.0)).rgb;
      halo += s * 1.45 * w;
      wsum += w;
    }
  }
  halo /= max(wsum, 0.0001);
  outColor = vec4(clamp(base.rgb + halo * u_params.y, 0.0, 1.0), base.a);
}`,

  bloom: `${FRAGMENT_HEADER}
void main() {
  vec2 px = 1.0 / max(u_resolution, vec2(1.0));
  vec4 base = texture(u_tex, v_uv);
  float thresh = u_params.x;
  float r = max(1.0, u_params.y);
  vec3 halo = vec3(0.0);
  float wsum = 0.0;
  for (int x = -3; x <= 3; x++) {
    for (int y = -3; y <= 3; y++) {
      float w = exp(-0.15 * float(x * x + y * y));
      vec3 s = texture(u_tex, clamp(v_uv + vec2(float(x), float(y)) * px * (r / 3.0), 0.0, 1.0)).rgb;
      float weight = clamp((luma(s) - thresh) / max(0.05, 1.0 - thresh), 0.0, 1.0);
      halo += s * weight * w;
      wsum += w;
    }
  }
  halo /= max(wsum, 0.0001);
  outColor = vec4(clamp(base.rgb + halo * u_params.z * 1.2, 0.0, 1.0), base.a);
}`,

  halation: `${FRAGMENT_HEADER}
void main() {
  vec2 px = 1.0 / max(u_resolution, vec2(1.0));
  vec4 base = texture(u_tex, v_uv);
  float thresh = u_params.x;
  float spread = max(1.0, u_params.y);
  vec3 scatter = vec3(0.0);
  float wsum = 0.0;
  for (int x = -4; x <= 4; x++) {
    for (int y = -4; y <= 4; y++) {
      float d2 = float(x * x + y * y);
      float w = exp(-0.12 * d2);
      vec3 s = texture(u_tex, clamp(v_uv + vec2(float(x), float(y)) * px * (spread / 4.0), 0.0, 1.0)).rgb;
      float hi = clamp((luma(s) - thresh) / max(0.05, 1.0 - thresh), 0.0, 1.0);
      scatter += vec3(hi * 1.0, hi * 0.32, hi * 0.08) * w;
      wsum += w;
    }
  }
  scatter /= max(wsum, 0.0001);
  vec3 screened = 1.0 - (1.0 - base.rgb) * (1.0 - clamp(scatter * u_amount * 1.6, 0.0, 1.0));
  outColor = vec4(clamp(screened, 0.0, 1.0), base.a);
}`,

  grain: `${FRAGMENT_HEADER}
void main() {
  vec4 base = texture(u_tex, v_uv);
  float cell = max(1.0, u_params.x);
  vec2 coord = floor(v_uv * u_resolution / cell);
  float n = hash21(coord + vec2(u_time * 13.7, u_time * 7.3));
  vec3 grainRgb = mix(base.rgb, vec3(n), clamp(u_amount * 0.35, 0.0, 1.0));
  vec3 overlay = mix(2.0 * base.rgb * vec3(n), 1.0 - 2.0 * (1.0 - base.rgb) * (1.0 - vec3(n)), step(0.5, base.rgb));
  outColor = vec4(clamp(mix(base.rgb, overlay, clamp(u_amount * 0.55, 0.0, 1.0)), 0.0, 1.0), base.a);
}`,

  vhs: `${FRAGMENT_HEADER}
void main() {
  vec2 px = 1.0 / max(u_resolution, vec2(1.0));
  float wobble = sin(v_uv.y * 42.0 + u_time * 6.0) * 0.004 * u_amount * u_params.x;
  float band = step(0.88, fract(v_uv.y * 3.0 + sin(u_time * 2.3) * 0.5 + u_seed * 0.001));
  float shift = wobble + band * (hash21(vec2(floor(v_uv.y * 24.0), floor(u_time * 12.0))) - 0.5) * 0.04 * u_amount;
  float smear = px.x * (2.0 + 6.0 * u_amount);
  float r = texture(u_tex, clamp(vec2(v_uv.x - shift - smear, v_uv.y), 0.0, 1.0)).r;
  float g = texture(u_tex, clamp(vec2(v_uv.x - shift * 0.5, v_uv.y), 0.0, 1.0)).g;
  float b = texture(u_tex, clamp(vec2(v_uv.x - shift + smear, v_uv.y), 0.0, 1.0)).b;
  float a = texture(u_tex, clamp(vec2(v_uv.x - shift, v_uv.y), 0.0, 1.0)).a;
  outColor = vec4(r, g, b, a);
}`,

  'chroma-split': `${FRAGMENT_HEADER}
void main() {
  vec2 px = 1.0 / max(u_resolution, vec2(1.0));
  float angle = radians(u_params.y);
  vec2 dir = vec2(cos(angle), sin(angle)) * px * u_params.x;
  float r = texture(u_tex, clamp(v_uv - dir, 0.0, 1.0)).r;
  vec4 center = texture(u_tex, v_uv);
  float b = texture(u_tex, clamp(v_uv + dir, 0.0, 1.0)).b;
  outColor = vec4(r, center.g, b, center.a);
}`,

  'light-leak': `${FRAGMENT_HEADER}
void main() {
  vec4 base = texture(u_tex, v_uv);
  float phase = 0.5 + 0.5 * sin(u_time * 0.9 + mod(u_seed, 7.0));
  float xDist = phase > 0.5 ? v_uv.x : (1.0 - v_uv.x);
  float falloff = clamp(1.0 - (xDist * 1.15 + v_uv.y * 0.35), 0.0, 1.0);
  vec3 leak = u_colorA * (falloff * falloff * u_amount * 0.85);
  vec3 screened = 1.0 - (1.0 - base.rgb) * (1.0 - clamp(leak, 0.0, 1.0));
  outColor = vec4(screened, base.a);
}`,

  glitch: `${FRAGMENT_HEADER}
void main() {
  float slices = max(2.0, u_params.x);
  float rowId = floor(v_uv.y * slices * 4.0);
  float trigger = step(0.65, hash21(vec2(rowId, floor(u_time * 8.0))));
  float shift = trigger * (hash21(vec2(rowId + 11.0, floor(u_time * 8.0))) * 2.0 - 1.0) * 0.06 * u_amount;
  vec2 uvR = clamp(vec2(v_uv.x + shift + 0.005 * u_amount, v_uv.y), 0.0, 1.0);
  vec2 uvG = clamp(vec2(v_uv.x + shift, v_uv.y), 0.0, 1.0);
  vec2 uvB = clamp(vec2(v_uv.x + shift - 0.005 * u_amount, v_uv.y), 0.0, 1.0);
  float r = texture(u_tex, uvR).r;
  vec4 gc = texture(u_tex, uvG);
  float b = texture(u_tex, uvB).b;
  outColor = vec4(r, gc.g, b, gc.a);
}`,

  mirror: `${FRAGMENT_HEADER}
void main() {
  vec2 uv = v_uv;
  int mode = int(u_params.x + 0.5);
  if (mode == 1) {
    uv.x = uv.x < 0.5 ? 1.0 - uv.x : uv.x;
  } else if (mode == 2) {
    uv.y = uv.y > 0.5 ? 1.0 - uv.y : uv.y;
  } else if (mode == 3) {
    uv.y = uv.y < 0.5 ? 1.0 - uv.y : uv.y;
  } else if (mode == 4) {
    uv = abs(uv - 0.5);
    uv = min(uv, 0.5 - uv) + 0.0;
    uv = vec2(v_uv.x > 0.5 ? 1.0 - v_uv.x : v_uv.x, v_uv.y > 0.5 ? 1.0 - v_uv.y : v_uv.y);
  } else {
    uv.x = uv.x > 0.5 ? 1.0 - uv.x : uv.x;
  }
  vec4 orig = texture(u_tex, v_uv);
  vec4 mir = texture(u_tex, clamp(uv, 0.0, 1.0));
  outColor = mix(orig, mir, clamp(u_amount, 0.0, 1.0));
}`,

  kaleidoscope: `${FRAGMENT_HEADER}
void main() {
  float segs = max(3.0, floor(u_params.x + 0.5));
  float rot = radians(u_params.y);
  vec2 p = v_uv - 0.5;
  float r = length(p);
  float theta = atan(p.y, p.x) + rot;
  float sector = 6.28318530718 / segs;
  theta = mod(theta, sector);
  if (theta < 0.0) theta += sector;
  if (theta > sector * 0.5) theta = sector - theta;
  vec2 uv = clamp(0.5 + vec2(cos(theta), sin(theta)) * r, 0.0, 1.0);
  vec4 orig = texture(u_tex, v_uv);
  vec4 kal = texture(u_tex, uv);
  outColor = mix(orig, kal, clamp(u_amount, 0.0, 1.0));
}`,

  fisheye: `${FRAGMENT_HEADER}
void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  float r = length(p);
  float k = u_params.x * u_amount;
  vec2 uv = v_uv;
  if (r > 0.0001) {
    float scale = k >= 0.0
      ? pow(clamp(r, 0.0, 1.4142), 1.0 + k * 0.85) / r
      : pow(clamp(r, 0.0, 1.4142), 1.0 / (1.0 - k * 0.85)) / r;
    uv = clamp((p * scale) * 0.5 + 0.5, 0.0, 1.0);
  }
  outColor = texture(u_tex, uv);
}`,

  'directional-blur': `${FRAGMENT_HEADER}
void main() {
  vec2 px = 1.0 / max(u_resolution, vec2(1.0));
  float dist = max(0.0, u_params.x);
  float angle = radians(u_params.y);
  vec2 dir = vec2(cos(angle), sin(angle)) * px * dist;
  vec4 sum = vec4(0.0);
  const int SAMPLES = 9;
  for (int i = 0; i < SAMPLES; i++) {
    float t = (float(i) / float(SAMPLES - 1)) - 0.5;
    sum += texture(u_tex, clamp(v_uv + dir * t, 0.0, 1.0));
  }
  outColor = sum / float(SAMPLES);
}`,

  pixelate: `${FRAGMENT_HEADER}
void main() {
  float block = max(1.0, u_params.x);
  vec2 grid = max(vec2(1.0), floor(u_resolution / block));
  vec2 uv = (floor(v_uv * grid) + 0.5) / grid;
  outColor = texture(u_tex, clamp(uv, 0.0, 1.0));
}`,

  halftone: `${FRAGMENT_HEADER}
void main() {
  float cell = max(2.0, u_params.x);
  float ang = radians(u_params.y);
  float c = cos(ang);
  float s = sin(ang);
  mat2 rot = mat2(c, -s, s, c);
  mat2 inv = mat2(c, s, -s, c);
  vec2 pos = v_uv * u_resolution;
  vec2 rpos = rot * pos;
  vec2 cellCenter = (floor(rpos / cell) + 0.5) * cell;
  vec2 sampleUv = clamp((inv * cellCenter) / u_resolution, 0.0, 1.0);
  vec4 col = texture(u_tex, sampleUv);
  float rad = (cell * 0.5) * sqrt(clamp(1.0 - luma(col.rgb), 0.0, 1.0)) * u_amount;
  float dist = length(rpos - cellCenter);
  float mask = 1.0 - smoothstep(rad - 0.7, rad + 0.7, dist);
  vec4 base = texture(u_tex, v_uv);
  outColor = mix(base, vec4(col.rgb * mask, col.a * mask), u_amount);
}`,

  scanlines: `${FRAGMENT_HEADER}
void main() {
  vec4 base = texture(u_tex, v_uv);
  float spacing = max(2.0, u_params.x);
  float roll = u_params.y;
  float y = v_uv.y * u_resolution.y + u_time * roll * 60.0;
  float line = step(0.55, fract(y / spacing));
  float dark = 1.0 - line * clamp(u_amount * 0.45, 0.0, 0.9);
  outColor = vec4(base.rgb * dark, base.a);
}`,

  duotone: `${FRAGMENT_HEADER}
void main() {
  vec4 base = texture(u_tex, v_uv);
  float l = clamp(luma(base.rgb), 0.0, 1.0);
  vec3 mapped = mix(u_colorA, u_colorB, l);
  outColor = vec4(mix(base.rgb, mapped, clamp(u_amount, 0.0, 1.0)), base.a);
}`,

  vignette: `${FRAGMENT_HEADER}
void main() {
  vec4 base = texture(u_tex, v_uv);
  float d = length(v_uv - 0.5) * 1.41421356;
  float falloff = smoothstep(0.45, 1.0, d);
  float dark = 1.0 - falloff * clamp(u_amount * 0.85, 0.0, 0.95);
  outColor = vec4(base.rgb * dark, base.a);
}`,

  'zoom-blur': `${FRAGMENT_HEADER}
void main() {
  vec2 center = vec2(u_params.y, u_params.z);
  float strength = clamp(u_params.x, 0.0, 1.0) * 0.32;
  vec4 sum = vec4(0.0);
  const int STEPS = 8;
  for (int i = 0; i < STEPS; i++) {
    float f = float(i) / float(STEPS - 1);
    float s = 1.0 - strength * f;
    vec2 uv = clamp(center + (v_uv - center) * s, 0.0, 1.0);
    sum += texture(u_tex, uv);
  }
  outColor = sum / float(STEPS);
}`,

  'film-burn': `${FRAGMENT_HEADER}
void main() {
  vec4 base = texture(u_tex, v_uv);
  float loop = max(0.2, u_params.x);
  float phase = mod(u_time, loop) / loop;
  vec2 center = vec2(
    0.5 + 0.2 * sin(u_time * 1.3 + mod(u_seed, 5.0)),
    0.5 + 0.2 * cos(u_time * 1.1 + mod(u_seed, 3.0))
  );
  float rad = 0.7 * (0.2 + phase * 0.8) * u_amount;
  float d = length(v_uv - center);
  float t = clamp(1.0 - d / max(0.01, rad), 0.0, 1.0);
  vec3 ember = mix(vec3(0.47, 0.12, 0.03), vec3(1.0, 0.96, 0.84), t * t);
  outColor = vec4(mix(base.rgb, ember, clamp(t * u_amount, 0.0, 1.0)), base.a);
}`,

  flicker: `${FRAGMENT_HEADER}
void main() {
  vec4 base = texture(u_tex, v_uv);
  float speed = u_params.x;
  float depth = u_params.y;
  float wobble = sin(u_time * speed) * 0.6 + sin(u_time * speed * 2.7 + 1.3) * 0.4;
  float factor = clamp(1.0 + wobble * depth * 0.35, 0.2, 2.0);
  outColor = vec4(clamp(base.rgb * factor, 0.0, 1.0), base.a);
}`,
};

let pool: WebGlPool | null = null;
let availabilityChecked = false;
let webglSupported = false;

function createWebGlCanvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement | null {
  const scope = globalThis as {
    OffscreenCanvas?: new (w: number, h: number) => OffscreenCanvas;
    document?: { createElement(tag: string): unknown };
  };
  try {
    if (typeof scope.OffscreenCanvas === 'function') {
      return new scope.OffscreenCanvas(width, height);
    }
    if (scope.document && typeof scope.document.createElement === 'function') {
      const el = scope.document.createElement('canvas') as HTMLCanvasElement;
      el.width = width;
      el.height = height;
      return el;
    }
  } catch {
    return null;
  }
  return null;
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function getOrCreatePool(): WebGlPool | null {
  if (pool && !pool.gl.isContextLost()) return pool;
  if (availabilityChecked && !webglSupported) return null;
  availabilityChecked = true;

  const canvas = createWebGlCanvas(2, 2);
  if (!canvas) {
    webglSupported = false;
    return null;
  }

  let gl: WebGL2RenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      antialias: false,
    }) as WebGL2RenderingContext | null;
  } catch {
    gl = null;
  }
  if (!gl) {
    webglSupported = false;
    return null;
  }

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const texture = gl.createTexture();
  if (!vao || !vbo || !texture) {
    webglSupported = false;
    return null;
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  webglSupported = true;
  pool = {
    canvas,
    gl,
    vao,
    vbo,
    texture,
    programs: new Map(),
  };
  return pool;
}

function getProgram(runner: WebGlPool, effectId: EffectId): WebGLProgram | null {
  const cached = runner.programs.get(effectId);
  if (cached) return cached;
  const fragSrc = FRAGMENT_SHADERS[effectId];
  if (!fragSrc) return null;

  const { gl } = runner;
  const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.bindAttribLocation(program, 0, 'a_pos');
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  runner.programs.set(effectId, program);
  return program;
}

function paramNum(params: Record<string, number | string | boolean>, key: string, fallback: number): number {
  const v = params[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const parsed = Number.parseFloat(v);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function parseHexRgb(color: unknown, fallback: [number, number, number]): [number, number, number] {
  if (typeof color !== 'string') return fallback;
  const text = color.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (!hex) return fallback;
  const digits = hex[1];
  if (digits.length === 3) {
    return [
      Number.parseInt(digits[0] + digits[0], 16) / 255,
      Number.parseInt(digits[1] + digits[1], 16) / 255,
      Number.parseInt(digits[2] + digits[2], 16) / 255,
    ];
  }
  return [
    Number.parseInt(digits.slice(0, 2), 16) / 255,
    Number.parseInt(digits.slice(2, 4), 16) / 255,
    Number.parseInt(digits.slice(4, 6), 16) / 255,
  ];
}

function hslToRgb01(deg: number, s = 0.72, l = 0.5): [number, number, number] {
  const h = (((deg % 360) + 360) % 360) / 360;
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number): number => {
    let x = t;
    if (x < 0) x += 1;
    if (x > 1) x -= 1;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [hue2rgb(h + 1 / 3), hue2rgb(h), hue2rgb(h - 1 / 3)];
}

function resolveUniforms(
  effectId: EffectId,
  width: number,
  amount: number,
  params: Record<string, number | string | boolean>,
): { p: [number, number, number, number]; colorA: [number, number, number]; colorB: [number, number, number] } {
  const scale = width / 1080;
  let p: [number, number, number, number] = [amount, 0, 0, 0];
  let colorA: [number, number, number] = [1, 0.6, 0.24];
  let colorB: [number, number, number] = [1, 0.85, 0.63];

  switch (effectId) {
    case 'blur':
      p = [Math.max(0, paramNum(params, 'radius', amount * Math.max(2, width * 0.01))), 0, 0, 0];
      break;
    case 'sharpen':
      p = [clamp01(paramNum(params, 'strength', paramNum(params, 'amount', amount))), 0, 0, 0];
      break;
    case 'glow':
      p = [
        Math.max(1, paramNum(params, 'radius', width * 0.02)),
        clamp01(paramNum(params, 'intensity', amount * 0.7)),
        0,
        0,
      ];
      break;
    case 'bloom':
      p = [
        clamp01(paramNum(params, 'threshold', 0.55)),
        Math.max(1, paramNum(params, 'radius', width * 0.03)),
        clamp01(paramNum(params, 'intensity', amount * 0.6)),
        0,
      ];
      break;
    case 'halation':
      p = [
        clamp01(paramNum(params, 'threshold', 0.72)),
        Math.max(1, paramNum(params, 'spread', 14) * Math.max(0.25, scale) * amount),
        0,
        0,
      ];
      break;
    case 'grain':
      p = [Math.max(1, paramNum(params, 'size', Math.max(1, width / 720))), 0, 0, 0];
      break;
    case 'vhs':
      p = [clamp01(paramNum(params, 'tracking', 0.6)), 0, 0, 0];
      break;
    case 'chroma-split':
      p = [
        Math.max(1, paramNum(params, 'offset', 6 * scale * amount) * amount + 1),
        paramNum(params, 'angle', 0),
        0,
        0,
      ];
      break;
    case 'light-leak':
      colorA = parseHexRgb(params.color, [1, 0.604, 0.235]);
      break;
    case 'glitch':
      p = [Math.max(1, paramNum(params, 'slices', 5)), 0, 0, 0];
      break;
    case 'mirror': {
      const modeMap: Record<string, number> = { left: 0, right: 1, top: 2, bottom: 3, quad: 4 };
      const mode = typeof params.mode === 'string' ? modeMap[params.mode] ?? 0 : 0;
      p = [mode, 0, 0, 0];
      break;
    }
    case 'kaleidoscope':
      p = [clamp(Math.round(paramNum(params, 'segments', 6)), 3, 12), paramNum(params, 'angle', 0), 0, 0];
      break;
    case 'fisheye':
      p = [clamp(paramNum(params, 'curvature', 0.5), -1, 1), 0, 0, 0];
      break;
    case 'directional-blur':
      p = [
        Math.max(1, paramNum(params, 'distance', 14) * Math.max(0.25, scale) * amount),
        paramNum(params, 'angle', 0),
        0,
        0,
      ];
      break;
    case 'pixelate': {
      const maxSize = paramNum(params, 'size', 48);
      p = [Math.max(2, Math.round(maxSize * amount * Math.max(1, scale))), 0, 0, 0];
      break;
    }
    case 'halftone':
      p = [Math.max(2, paramNum(params, 'size', paramNum(params, 'dotSize', 8 * scale))), paramNum(params, 'angle', 15), 0, 0];
      break;
    case 'scanlines':
      p = [Math.max(2, paramNum(params, 'spacing', 4 * scale)), paramNum(params, 'speed', paramNum(params, 'roll', 0)), 0, 0];
      break;
    case 'duotone':
      if (typeof params.dark === 'string') colorA = parseHexRgb(params.dark, [0.043, 0.063, 0.125]);
      else if (typeof params.hueA === 'number') colorA = hslToRgb01(params.hueA, 0.72, 0.22);
      else colorA = [0.043, 0.063, 0.125];
      if (typeof params.light === 'string') colorB = parseHexRgb(params.light, [1, 0.851, 0.627]);
      else if (typeof params.hueB === 'number') colorB = hslToRgb01(params.hueB, 0.78, 0.74);
      else colorB = [1, 0.851, 0.627];
      break;
    case 'zoom-blur':
      p = [
        clamp01(paramNum(params, 'strength', amount)),
        clamp01(paramNum(params, 'centerX', 0.5)),
        clamp01(paramNum(params, 'centerY', 0.5)),
        0,
      ];
      break;
    case 'film-burn':
      p = [Math.max(0.2, paramNum(params, 'loop', 3)), 0, 0, 0];
      break;
    case 'flicker':
      p = [paramNum(params, 'speed', paramNum(params, 'rate', 12)), clamp01(paramNum(params, 'depth', amount)), 0, 0];
      break;
    default:
      break;
  }

  return { p, colorA, colorB };
}

function drawQuad(
  runner: WebGlPool,
  width: number,
  height: number,
  effectId: EffectId,
  options: WebGlEffectRunOptions,
  uploadSource: () => void,
): boolean {
  const { gl, canvas, vao, texture } = runner;
  const program = getProgram(runner, effectId);
  if (!program) return false;

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }

  gl.viewport(0, 0, width, height);
  gl.useProgram(program);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  uploadSource();

  const { p, colorA, colorB } = resolveUniforms(effectId, width, options.amount, options.params);
  gl.uniform1i(gl.getUniformLocation(program, 'u_tex'), 0);
  gl.uniform2f(gl.getUniformLocation(program, 'u_resolution'), width, height);
  gl.uniform1f(gl.getUniformLocation(program, 'u_amount'), clamp01(options.amount));
  gl.uniform1f(gl.getUniformLocation(program, 'u_time'), Number.isFinite(options.timeSec) ? options.timeSec : 0);
  gl.uniform1f(gl.getUniformLocation(program, 'u_seed'), Number.isFinite(options.seed) ? options.seed : 1);
  gl.uniform4f(gl.getUniformLocation(program, 'u_params'), p[0], p[1], p[2], p[3]);
  gl.uniform3f(gl.getUniformLocation(program, 'u_colorA'), colorA[0], colorA[1], colorA[2]);
  gl.uniform3f(gl.getUniformLocation(program, 'u_colorB'), colorB[0], colorB[1], colorB[2]);

  gl.bindVertexArray(vao);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  gl.bindVertexArray(null);
  return true;
}

/** True when a WebGL2 headless shader runner can be created in this runtime. */
export function isWebGl2Available(): boolean {
  return getOrCreatePool() !== null;
}

/**
 * Run a GPU WebGL2 shader effect over an RGBA buffer and return the processed
 * buffer, or `null` when WebGL2 is unavailable (Node/Vitest/Canvas-only hosts).
 */
export function runWebGlEffect(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  effectId: EffectId,
  options: WebGlEffectRunOptions,
): Uint8ClampedArray | null {
  const runner = getOrCreatePool();
  if (!runner) return null;
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  if (rgba.length < w * h * 4) return null;

  const { gl } = runner;
  let uploaded = false;
  const ok = drawQuad(runner, w, h, effectId, options, () => {
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    uploaded = true;
  });
  if (!ok || !uploaded) return null;

  const out = new Uint8ClampedArray(w * h * 4);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return out;
}

/**
 * Execute an effect on a 2D `ScratchContext` via the pooled WebGL2 runner.
 * Returns `false` when WebGL2 is unavailable or cannot upload the context's
 * backing canvas, signalling the caller to use its deterministic software pass.
 */
export function runWebGlEffectOnContext(
  ctx: ScratchContext,
  width: number,
  height: number,
  effectId: EffectId,
  options: WebGlEffectRunOptions,
): boolean {
  if (options.amount <= 0) return false;
  const runner = getOrCreatePool();
  if (!runner) return false;

  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const sourceCanvas = ctx.canvas as unknown as TexImageSource | undefined;
  if (!sourceCanvas) return false;

  const { gl } = runner;
  try {
    const ok = drawQuad(runner, w, h, effectId, options, () => {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
    });
    if (!ok) return false;

    ctx.save();
    try {
      ctx.globalCompositeOperation = 'copy';
      ctx.globalAlpha = 1;
      ctx.filter = 'none';
      ctx.drawImage(runner.canvas as unknown as CanvasImageSource, 0, 0, w, h);
    } finally {
      ctx.restore();
    }
    return true;
  } catch {
    return false;
  }
}

/** Reset pooled WebGL2 state (for tests). */
export function resetWebGlPool(): void {
  pool = null;
  availabilityChecked = false;
  webglSupported = false;
}
