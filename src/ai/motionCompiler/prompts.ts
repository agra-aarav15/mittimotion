/**
 * Prompt contracts for the 4-stage compiler.
 *
 * The prompts are the actual product surface for "any model": a small local
 * model or a CLI tool gets the same, tightly specified, JSON-only contract as a
 * frontier model, with the layer/parameter vocabulary, MotionSites art-direction
 * blueprints, and React-Bits `mm.*` primitives spelled out so it never has to
 * guess.
 */
import {
  MOTION_TASTE_RULES,
  blueprintPromptSummary,
  getMotionBlueprint,
  matchMotionBlueprint,
} from './blueprints';
import type { MotionBeatSheet, MotionBeatScene, MotionReelAspect, MotionReelRequest } from './types';

/** Warm palette so a model that ignores the theme still lands on-brand. */
export const HOUSE_PALETTE = {
  bgPrimary: '#0f0e0d',
  bgSecondary: '#12100e',
  surface: '#1b1816',
  textPrimary: '#f3ede4',
  textMuted: '#a89e93',
  accent: '#ff6a1a',
  accentBright: '#f0a077',
} as const;

export const HOUSE_TYPOGRAPHY = {
  display: 'Bricolage Grotesque',
  body: 'Bricolage Grotesque',
  mono: 'JetBrains Mono',
} as const;

/** Layer vocabulary. Kept in sync with src/motion/sceneDsl/layers.ts. */
export const SCENE_LAYER_CONTRACT = `Layer kinds and their \`props\` (all geometry is normalized, see below):
- "background": { variant?: "solid"|"linear"|"radial", angle?: number }
- "gridBackground": { spacing?: number, perspective?: "flat"|"perspective", scrollSpeed?: number, dot?: boolean }
- "particleField": { count?: number, style?: "dust"|"sparks"|"confetti", speed?: number, seed?: number }
- "kineticText": { text, size?, weight?, align?: "left"|"center"|"right", mode?: "word"|"line"|"char", reveal?: "springPop"|"slideUp"|"wipe"|"typewriter", karaoke?: boolean, letterSpacing?: number, maxWidth?: number }
- "bentoCard": { kicker?, metric?, headline, subtitle?, icon?, progress?: number, sparkline?: number[] }
- "codeBlock": { filename?, language?, code, startLine?: number, highlightLines?: number[], reveal?: "lines"|"chars" }
- "terminalWindow": { title?, prompt?, lines: string[], reveal?: "lines"|"chars", cursor?: boolean }
- "barChart": { title?, labels: string[], values: number[], max?: number, unit?: string }
- "lineChart": { title?, values: number[], labels?: string[], unit?: string, showEndpoint?: boolean }
- "counter": { prefix?, from?: number, to: number, decimals?: number, suffix?, label?, size? }
- "badge": { text, variant?: "pill"|"outline"|"solid", icon? }
- "vectorShape": { shape: "rect"|"ellipse"|"triangle"|"star"|"blob"|"ring", fill?: "accent"|"surface"|"text", stroke?: boolean }
- "arrowCallout": { from: { x, y }, to: { x, y }, label?, curve? }
- "deviceMockup": { device?: "phone"|"browser", title?, lines?: string[] }
- "cursorClick": { waypoints: [{ x, y, t }], clickAt?: number, label? }`;

/** Mode 1 JSON contract. */
export const SCENE_SPEC_CONTRACT = `MotionSceneSpec JSON:
{
  "version": 1,
  "title": string,
  "theme": { "bgPrimary", "bgSecondary", "surface", "border", "textPrimary", "textMuted", "accent", "accentBright" },
  "camera": { "zoom"?: [{"t": seconds, "v": number, "ease"?: "linear"|"easeIn"|"easeOut"|"easeInOut"|"spring"}], "x"?: [...], "y"?: [...], "rotation"?: [...], "shake"?: { "intensity": number, "frequency"?: number, "start"?: number, "end"?: number } },
  "layers": [ { "id": string, "kind": LAYER_KIND, "start": seconds, "duration": seconds,
                "x"?: number, "y"?: number, "width"?: number, "height"?: number,
                "scale"?: number, "rotation"?: degrees, "opacity"?: 0..1,
                "enter"?: { "type": "springPop"|"slideUp"|"slideDown"|"slideLeft"|"slideRight"|"wipe"|"typewriter"|"blurIn"|"fade", "duration"?, "delay"?, "stagger"?, "stiffness"?, "damping"? },
                "exit"?: { "type": "fade"|"slideDown"|"slideUp"|"scaleOut", "duration"? },
                "props": { ... } } ],
  "paramSchema"?: [ { "key", "label", "type": "text"|"number"|"color"|"boolean"|"select", "default", "min"?, "max"?, "step"?, "options"? } ]
}
Geometry: x/y are offsets from the frame CENTRE in units of frame size (-0.5 = far left, 0 = centre, 0.5 = far right).
width/height are fractions of the frame (1 = full width/height). Always include a "background" layer with start 0 covering the whole scene.
${SCENE_LAYER_CONTRACT}`;

/** Mode 2 JavaScript contract. */
export const SCRIPT_MODULE_CONTRACT = `MotionScriptModule JSON:
{
  "version": 1,
  "title": string,
  "entry": "masterComposition.js",
  "files": [ { "path": "theme.js"|"helpers.js"|"scenes/sceneN.js"|"masterComposition.js", "role": "theme"|"helpers"|"scene"|"entry", "code": string } ],
  "paramSchema"?: [ { "key", "label", "type", "default", ... } ],
  "scenes"?: [ { "id", "title", "start", "duration" } ]
}
Each file is CommonJS-lite: require("./theme.js") resolves inside the bundle, module.exports is honoured,
and ES-module \`export const params = [...]\` / \`export function render(api)\` are also accepted.
The entry file must export \`render(api)\`; scene files export \`render(api)\` and receive theme/helpers on api.

THE FROZEN \`mm\` SDK (passed to every file as a global, and available as \`api.mm\`):
  mm.clamp(v,min,max) mm.lerp(a,b,t) mm.remap(v,inMin,inMax,outMin,outMax) mm.smoothstep(t)
  mm.spring(t, {stiffness,damping,mass,from,to}) mm.interpolate(t,[t0,t1],[v0,v1],easing?) mm.sequence(t,start,duration)
  mm.stagger(t,index,count,{step,stagger}) mm.easings.{linear,easeIn,easeOut,easeInOut,cubicOut,expoOut,backOut}
  mm.rng(seed) -> () => 0..1   mm.noise1D(x,seed)
  mm.stage = { width, height, cx, cy, left, top, right, bottom, safe, aspect }
  mm.withCamera(ctx,{zoom,x,y,rotation,shake},fn)
  BACKGROUNDS:
    mm.bg.solid(ctx,color) mm.bg.gradient(ctx,{from,to,angle}) mm.bg.grid(ctx,{spacing,scroll,alpha,dot})
    mm.bg.particles(ctx,{count,seed,speed,style,time,alpha})
    mm.bg.aurora(ctx,{stops,speed,time,alpha,intensity})
    mm.bg.silk(ctx,{color,speed,time,scale,alpha})
    mm.bg.beams(ctx,{color,count,angle,speed,time,alpha})
    mm.bg.dotGrid(ctx,{spacing,radius,activeRadius,pointerX,pointerY,color,accent,time,alpha})
    mm.bg.waves(ctx,{color,amplitude,frequency,speed,time,lines,alpha})
  TEXT:
    mm.text.title(ctx,text,{x,y,size,color,align,weight,maxWidth})
    mm.text.kinetic(ctx,text,{...opts,progress,mode})
    mm.text.blurReveal(ctx,text,{x,y,size,color,progress,stagger,by,direction,align,maxWidth})
    mm.text.splitPop(ctx,text,{x,y,size,color,progress,stagger,by,align,maxWidth})
    mm.text.decrypted(ctx,text,{x,y,size,color,progress,seed,align,maxWidth})
    mm.text.shiny(ctx,text,{x,y,size,color,highlightColor,progress,speed,time,align,maxWidth})
    mm.text.gradient(ctx,text,{x,y,size,colors,angle,time,align,maxWidth})
    mm.text.glitch(ctx,text,{x,y,size,color,accent,intensity,time,align,maxWidth})
    mm.text.curvedLoop(ctx,text,{cx,cy,radius,size,color,speed,time,alpha})
    mm.text.paragraph(ctx,text,{x,y,size,color,width,lineHeight,align})
    mm.text.badge(ctx,text,{x,y,size,color,bg,align})
    mm.text.counter(ctx,{x,y,from,to,progress,decimals,prefix,suffix,size,color,label})
  UI:
    mm.ui.card(ctx,{x,y,width,height,kicker,headline,subtitle,icon,progress,theme})
    mm.ui.spotlightCard(ctx,{x,y,width,height,kicker,headline,subtitle,spotlightX,spotlightY,spotlightColor,progress,theme})
    mm.ui.tiltedCard(ctx,{x,y,width,height,kicker,headline,subtitle,tiltX,tiltY,progress,theme})
    mm.ui.glassSurface(ctx,{x,y,width,height,radius,borderColor,alpha,theme})
    mm.ui.bentoGrid(ctx,{x,y,width,height,cells:[{kicker,metric,subtitle}],theme})
    mm.ui.codeWindow(ctx,{x,y,width,height,filename,language,code,reveal,theme})
    mm.ui.terminal(ctx,{x,y,width,height,title,lines,reveal,theme})
    mm.ui.browserFrame / mm.ui.phoneFrame / mm.ui.cursor
  CHARTS & DRAW:
    mm.chart.bars(ctx,{x,y,width,height,labels,values,progress,theme}) mm.chart.sparkline(...) mm.chart.ringProgress(...)
    mm.draw.roundRect(ctx,x,y,w,h,r,{fill,stroke,lineWidth}) mm.draw.pill(ctx,x,y,w,h,{fill,stroke})
    mm.draw.arrow(ctx,from,to,opts) mm.draw.glowCircle(ctx,x,y,r,color) mm.draw.lineWipe(ctx,...)
    mm.draw.svgPath(ctx,pathData,{x,y,scale,progress,color,lineWidth,fill})

COORDINATES: the compositor has already translated the origin to the CENTRE of the canvas before your code runs.
The \`mm\` helpers handle that for you: they draw in TOP-LEFT design space (0,0 to mm.stage.width/height) and
compensate internally. If you draw directly with raw ctx calls, wrap them in mm.stageSpace(ctx, () => { ... })
so you do not draw off-centre. NEVER assume 0,0 is the top-left of the raw context.

RULES: pure and deterministic (no Date.now, no Math.random — use mm.rng(seed)); no network; no DOM
(window/document/fetch/process are undefined). Keep each scene file 60–140 lines.
MOTIONSITES TASTE: ${MOTION_TASTE_RULES.join(' ')}`;

/** Mode 3 SVG component contract. */
export const COMPONENT_HTML_CONTRACT = `MotionComponentHtml JSON (Mode 3 deterministic SVG scene):
{
  "version": 1,
  "title": string,
  "html": string,          // ONE self-contained <svg viewBox="0 0 W H"> document
  "width"?: number,        // authoring width, e.g. 1080
  "height"?: number,       // authoring height, e.g. 1920
  "paramSchema"?: [ { "key", "label", "type": "text"|"number"|"color"|"boolean"|"select", "default" } ]
}
The "html" field MUST contain a single <svg> document — NOT HTML. There is no browser in the render
path: it is rasterised by a deterministic SVG interpreter, so only these elements paint:
svg, g, rect, circle, ellipse, line, polyline, polygon, path, text, tspan, defs, linearGradient,
radialGradient; attributes fill, stroke, stroke-width, opacity, transform (translate/rotate/scale/matrix),
font-size, font-family, font-weight, text-anchor, letter-spacing, viewBox.
Path commands M L H V C S Q T Z are supported (arcs are flattened). Zero <script>, zero CSS classes,
zero external URLs/fonts/images/raster data. Use crisp hex tokens from the reel theme.
Motion comes from two placeholders the renderer substitutes every frame: {{progress}} (0..1) and {{t}}
(seconds), e.g. opacity="{{progress}}". Ideal for bespoke vector diagrams, kinetic typographic posters,
logos and architectural schematics.`;

/** Design space of an aspect, for prompts and the validator. */
export function designSpaceFor(aspect: MotionReelAspect): { width: number; height: number } {
  if (aspect === '9:16') return { width: 1080, height: 1920 };
  if (aspect === '1:1') return { width: 1080, height: 1080 };
  return { width: 1920, height: 1080 };
}

const JSON_ONLY = 'Respond with ONE valid JSON object only. No markdown fences, no commentary, no trailing prose.';

// ---------------------------------------------------------------------------
// Stage 1 — director / beat sheet
// ---------------------------------------------------------------------------

export function beatSheetSystemPrompt(): string {
  return [
    'You are the director of a short, high-craft motion-graphics reel for MittiMotion, an art-directed studio video tool.',
    'Choose ONE MotionSites art-direction blueprint that best fits the brief:',
    blueprintPromptSummary(),
    'Break the brief into 3–7 scenes with a clear narrative arc: hook, build, proof, payoff.',
    'Scene archetypes: "kinetic-hook", "product-bento", "code-walkthrough", "metrics-chart", "architecture-flow", "cta-outro".',
    'Every scene must have a concrete visualHook a renderer can execute (what moves, what text, what data).',
    'If a scene is best rendered as bespoke vector/SVG/editorial HTML card, you may set "preferredEngine": "component-svg"; otherwise use "code-sdk" or "scene-dsl".',
    `Taste constraints: ${MOTION_TASTE_RULES.slice(0, 4).join(' ')}`,
    JSON_ONLY,
    'Shape: { "title": string, "logline": string, "blueprintId": string, "palette": { "bgPrimary","bgSecondary","surface","textPrimary","textMuted","accent","accentBright" }, "typography": { "display","body","mono" }, "scenes": [ { "id","title","start","duration","visualHook","sceneArchetype","narrationCaption"?,"preferredEngine"? } ] }',
  ].join('\n');
}

export function beatSheetUserPrompt(request: MotionReelRequest): string {
  const suggested = request.blueprintId
    ? getMotionBlueprint(request.blueprintId)
    : matchMotionBlueprint(request.prompt);
  const lines: string[] = [
    `Brief: ${request.prompt.trim() || 'A confident product launch reel.'}`,
    `Total duration: ${request.durationSec}s. Aspect: ${request.aspect}.`,
    `Suggested MotionSites blueprint: "${suggested.id}" (${suggested.name}) — ${suggested.tagline}`,
    'Scene durations MUST sum to the total duration, start at 0 and be contiguous (scene N starts where N-1 ended).',
  ];
  const context = request.context;
  if (context?.hasFootage) {
    lines.push(
      `The project already has footage${
        context.existingDurationSec ? ` (about ${Math.round(context.existingDurationSec)}s)` : ''
      }; the motion scenes will be layered on top of it, so keep hooks punchy and avoid a full-frame background on every scene.`,
    );
  } else {
    lines.push('The project is BLANK (no imported media): every scene must carry its own full-frame background.');
  }
  if (context?.mediaLabels?.length) {
    lines.push(`Footage on the timeline: ${context.mediaLabels.slice(0, 12).join(', ')}.`);
  }
  if (context?.notes) lines.push(`Extra context: ${context.notes.slice(0, 800)}`);
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Stage 2 — theme
// ---------------------------------------------------------------------------

export function themeSystemPrompt(): string {
  return [
    'You are the art director. Turn a beat sheet into ONE reusable design token set so every scene looks like it came from the same studio.',
    'Honour the selected MotionSites blueprint palette and typography. Never introduce generic purple/violet/cyan-neon slop.',
    JSON_ONLY,
    'Shape: { "theme": { "bgPrimary","bgSecondary","surface","border","textPrimary","textMuted","accent","accentBright","fontDisplay","fontBody","fontMono" }, "motionNotes": string }',
  ].join('\n');
}

export function themeUserPrompt(beat: MotionBeatSheet, aspect: MotionReelAspect): string {
  const bp = getMotionBlueprint(beat.blueprintId);
  return [
    `Reel: ${beat.title} — ${beat.logline}`,
    `Blueprint: ${bp.name} (${bp.id}), scaleRatio=${bp.typography.scaleRatio}x, safeInset=${Math.round(bp.layout.safeInsetFrac * 100)}%, pacing=${bp.pacing.cameraMotion}/${bp.pacing.preferredEase}.`,
    `Aspect: ${aspect}.`,
    `Scenes: ${beat.scenes.map((scene) => `${scene.title} (${scene.sceneArchetype})`).join('; ')}.`,
    `Starting palette: ${JSON.stringify(beat.palette)}.`,
    'Ensure textPrimary on bgPrimary has a contrast ratio above 7:1, and surface sits between them.',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Stage 3 — per-scene generation
// ---------------------------------------------------------------------------

export function sceneScriptSystemPrompt(): string {
  return [
    'You are a senior motion engineer writing ONE scene of a reel as a small multi-file JavaScript bundle.',
    SCRIPT_MODULE_CONTRACT,
    JSON_ONLY,
    'Shape: { "version": 1, "title": string, "entry": "masterComposition.js", "files": [ { "path": string, "role": "theme"|"helpers"|"scene"|"entry", "code": string } ], "paramSchema": [ ... ] }',
  ].join('\n');
}

export function sceneScriptUserPrompt(input: {
  scene: MotionBeatScene;
  beat: MotionBeatSheet;
  aspect: MotionReelAspect;
  themeJson: string;
  helpersJson?: string;
  sceneIndex: number;
  sceneCount: number;
}): string {
  const stage = designSpaceFor(input.aspect);
  const bp = getMotionBlueprint(input.beat.blueprintId);
  const safePx = Math.round(Math.min(stage.width, stage.height) * bp.layout.safeInsetFrac);
  return [
    `Reel: ${input.beat.title} (${input.beat.logline})`,
    `Blueprint: ${bp.name} (${bp.id}) — preferred primitives: bg=${bp.preferredPrimitives.bg.join('/')}, text=${bp.preferredPrimitives.text.join('/')}, ui=${bp.preferredPrimitives.ui.join('/')}, draw=${bp.preferredPrimitives.draw.join('/')}.`,
    `Safe margin: >= ${safePx}px from all edges. Display/body ratio: ${bp.typography.scaleRatio}x.`,
    `Taste rules: ${bp.tasteRules.join(' ')}`,
    `Scene ${input.sceneIndex + 1} of ${input.sceneCount}: "${input.scene.title}" (${input.scene.sceneArchetype})`,
    `Duration ${input.scene.duration}s. Visual hook: ${input.scene.visualHook}`,
    input.scene.narrationCaption ? `Caption/narration: ${input.scene.narrationCaption}` : '',
    `Design space: ${stage.width}x${stage.height} (top-left origin via mm).`,
    `Shared theme (already written, do not change the token names):\n${input.themeJson}`,
    input.helpersJson ? `Shared helpers (already written):\n${input.helpersJson.slice(0, 4_000)}` : '',
    'Return the FULL module for this scene only: theme.js (identical tokens), helpers.js, the scene file, and masterComposition.js which requires them and renders the scene.',
    `Use motion: an entrance that lands in the first ${bp.pacing.enterDurationSec}s (${bp.pacing.preferredEase}), continuous movement through the middle, and a clean exit in the last ${bp.pacing.exitDurationSec}s.`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function sceneSpecSystemPrompt(): string {
  return [
    'You are a senior motion designer writing ONE scene as a declarative Scene Graph JSON spec.',
    SCENE_SPEC_CONTRACT,
    JSON_ONLY,
    'Shape: { "version": 1, "title": string, "theme": { ... }, "camera"?: { ... }, "layers": [ ... ], "paramSchema"?: [ ... ] }',
  ].join('\n');
}

export function sceneSpecUserPrompt(input: {
  scene: MotionBeatScene;
  beat: MotionBeatSheet;
  aspect: MotionReelAspect;
  sceneIndex: number;
  sceneCount: number;
}): string {
  const stage = designSpaceFor(input.aspect);
  const bp = getMotionBlueprint(input.beat.blueprintId);
  return [
    `Reel: ${input.beat.title} (${input.beat.logline})`,
    `Blueprint: ${bp.name} (${bp.id}), safe margin ${Math.round(bp.layout.safeInsetFrac * 100)}%, pacing=${bp.pacing.cameraMotion}/${bp.pacing.preferredEase}.`,
    `Scene ${input.sceneIndex + 1} of ${input.sceneCount}: "${input.scene.title}" (${input.scene.sceneArchetype})`,
    `Duration ${input.scene.duration}s. Visual hook: ${input.scene.visualHook}`,
    input.scene.narrationCaption ? `Caption/narration: ${input.scene.narrationCaption}` : '',
    `Design space: ${stage.width}x${stage.height}.`,
    `Palette: ${JSON.stringify(input.beat.palette)}; typography: ${JSON.stringify(input.beat.typography)}.`,
    'Every layer "start"/"duration" must fit inside the scene duration. Keep all text inside safe margins. Include a camera move on most scenes.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function sceneComponentSystemPrompt(): string {
  return [
    'You are a senior motion designer crafting ONE bespoke HTML/SVG vector scene (Mode 3) for MittiMotion.',
    COMPONENT_HTML_CONTRACT,
    JSON_ONLY,
  ].join('\n');
}

export function sceneComponentUserPrompt(input: {
  scene: MotionBeatScene;
  beat: MotionBeatSheet;
  aspect: MotionReelAspect;
  sceneIndex: number;
  sceneCount: number;
}): string {
  const stage = designSpaceFor(input.aspect);
  const bp = getMotionBlueprint(input.beat.blueprintId);
  return [
    `Reel: ${input.beat.title} (${input.beat.logline})`,
    `Blueprint: ${bp.name} (${bp.id}), palette=${JSON.stringify(input.beat.palette)}, typography=${JSON.stringify(input.beat.typography)}.`,
    `Scene ${input.sceneIndex + 1} of ${input.sceneCount}: "${input.scene.title}" (${input.scene.sceneArchetype}), duration ${input.scene.duration}s.`,
    `Visual hook: ${input.scene.visualHook}`,
    `Canvas target size: ${stage.width}x${stage.height}.`,
    'Build crisp inline SVG/HTML with zero external URLs and zero <script> tags.',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Stage 4 — repair
// ---------------------------------------------------------------------------

export function repairSystemPrompt(engine: 'code-sdk' | 'scene-dsl' | 'component-svg'): string {
  const contract =
    engine === 'code-sdk'
      ? SCRIPT_MODULE_CONTRACT
      : engine === 'component-svg'
        ? COMPONENT_HTML_CONTRACT
        : SCENE_SPEC_CONTRACT;
  return [
    'You are fixing ONE scene of a motion reel that failed automated frame verification.',
    contract,
    'Return the COMPLETE corrected scene payload in the same JSON shape you were given — never a diff, never an explanation.',
    'Fix exactly what the diagnostics report. Keep everything that already works.',
    JSON_ONLY,
  ].join('\n');
}

export function repairUserPrompt(input: {
  engine: 'code-sdk' | 'scene-dsl' | 'component-svg';
  title: string;
  aspect: MotionReelAspect;
  duration: number;
  previousJson: string;
  diagnostics: string;
}): string {
  const stage = designSpaceFor(input.aspect);
  return [
    `Scene "${input.title}" (${input.engine}) for a ${stage.width}x${stage.height} frame, duration ${input.duration}s.`,
    'Automated verification failed with:',
    input.diagnostics || '- (no detail)',
    'The scene that produced those failures was:',
    input.previousJson.slice(0, 12_000),
    'Return the corrected, complete payload.',
  ].join('\n');
}
