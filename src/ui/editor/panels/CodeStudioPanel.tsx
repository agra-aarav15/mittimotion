/**
 * Code Studio — live editing for programmatic motion clips.
 *
 * A motion clip either carries a Mode 2 multi-file JavaScript module
 * (`motion.scriptModule`) or a Mode 1 declarative scene graph
 * (`motion.sceneSpec`). This panel edits those payloads in place:
 *
 *   keystroke -> 300ms debounce (or Cmd/Ctrl+Enter) -> ONE store update
 *
 * so an edit is a single undo step, exactly like every other panel. After each
 * commit the scene is re-validated through the compiler's own headless
 * validator, so the banner reports what actually rendered — never a guess.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { runMotionCompiler, validateMotionInstance } from '@/ai/motionCompiler';
import type { MotionValidationIssue } from '@/ai/motionCompiler';
import {
  CUSTOM_COMPONENT_TEMPLATE_ID,
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  type AddMotionOp,
  type MotionComponentHtml,
  type MotionInstance,
  type MotionSceneSpec,
  type MotionScriptFile,
  type MotionScriptModule,
} from '@/core/types';
import { useEditorStore } from '@/core/store';
import { Button, useToast } from '@/ui/primitives';
import { IconAlert, IconCheck, IconPlus, IconRefresh } from '@/ui/icons';
import './AiDirectorPanel.css';

const DEBOUNCE_MS = 300;

/** Aspect the compiler should assume when repairing this project's scenes. */
function aspectFor(width: number, height: number): '9:16' | '16:9' | '1:1' {
  if (height > width) return '9:16';
  if (Math.abs(width - height) <= Math.max(width, height) * 0.05) return '1:1';
  return '16:9';
}

/**
 * Starter Mode 2 module.
 *
 * Written in the sandbox's own CommonJS-lite dialect (`require` / `module.exports`)
 * — an `import ... from` entry would never resolve inside the bundle, which is
 * exactly the bug that used to make a freshly created code scene render blank.
 * It also demonstrates the frozen `mm` SDK so the first thing a user sees is a
 * finished-looking frame, not a rectangle.
 */
export const STARTER_SCENE_MODULE: MotionScriptModule = {
  version: 1,
  title: 'New code scene',
  entry: 'masterComposition.js',
  files: [
    {
      path: 'theme.js',
      role: 'theme',
      code: [
        '// Shared design tokens for this scene.',
        'module.exports = {',
        "  bgPrimary: '#0f0e0d',",
        "  bgSecondary: '#12100e',",
        "  surface: '#1b1816',",
        "  textPrimary: '#f3ede4',",
        "  textMuted: '#a89e93',",
        "  accent: '#ff6a1a',",
        "  accentBright: '#f0a077',",
        '};',
        '',
      ].join('\n'),
    },
    {
      path: 'helpers.js',
      role: 'helpers',
      code: [
        '// Deterministic helpers: no Date.now, no Math.random.',
        'function appear(progress, start, span) {',
        '  const t = (progress - start) / Math.max(0.0001, span);',
        '  return t < 0 ? 0 : t > 1 ? 1 : t;',
        '}',
        'module.exports = { appear };',
        '',
      ].join('\n'),
    },
    {
      path: 'scenes/scene1.js',
      role: 'scene',
      code: [
        "const theme = require('../theme.js');",
        '',
        'function render(api) {',
        '  const { ctx, mm, t, progress, params } = api;',
        '  const accent = params.accent || theme.accent;',
        '',
        '  // 1. Procedural background.',
        '  mm.bg.aurora(ctx, { from: theme.bgPrimary, to: theme.bgSecondary, accent: accent, time: t });',
        '',
        '  // 2. Kinetic headline, centred on the stage.',
        '  mm.text.blurReveal(ctx, params.headline || "New code scene", {',
        '    x: mm.stage.cx, y: mm.stage.cy - 40, size: 128, align: "center",',
        '    maxWidth: mm.stage.width * 0.82, progress: Math.min(1, progress * 1.6),',
        '    color: theme.textPrimary, theme: theme',
        '  });',
        '',
        '  // 3. Detail that carries the accent.',
        '  mm.draw.lineWipe(ctx, { x: mm.stage.width * 0.18, y: mm.stage.cy + 70,',
        '    width: mm.stage.width * 0.64 * Math.min(1, progress * 1.4), height: 6, color: accent });',
        '}',
        '',
        'module.exports = { render };',
        '',
      ].join('\n'),
    },
    {
      path: 'masterComposition.js',
      role: 'entry',
      code: [
        "const scene1 = require('./scenes/scene1.js');",
        "const theme = require('./theme.js');",
        "const helpers = require('./helpers.js');",
        '',
        '// The entry owns the frame; scene files receive the resolved context.',
        'function render(api) {',
        '  return scene1.render(Object.assign({}, api, { theme: theme, helpers: helpers }));',
        '}',
        '',
        'module.exports = { render };',
        '',
      ].join('\n'),
    },
  ],
  paramSchema: [
    { key: 'headline', label: 'Headline', type: 'text', default: 'New code scene' },
    { key: 'accent', label: 'Accent colour', type: 'color', default: '#ff6a1a' },
    { key: 'speed', label: 'Speed', type: 'number', default: 1, min: 0.25, max: 4, step: 0.25 },
  ],
  scenes: [{ id: 'scene1', title: 'New code scene', start: 0, duration: 5 }],
};

export const STARTER_SCENE_SPEC: MotionSceneSpec = {
  version: 1,
  title: 'New Scene DSL scene',
  theme: {
    bgPrimary: '#0f0e0d',
    bgSecondary: '#181614',
    surface: '#201d1a',
    border: '#2e2925',
    textPrimary: '#f3ede4',
    textMuted: '#a89f94',
    accent: '#e07a4f',
    accentBright: '#f3a26d',
  },
  layers: [
    {
      id: 'headline',
      kind: 'kineticText',
      start: 0,
      duration: 5,
      x: 0,
      y: -0.05,
      width: 0.82,
      enter: { type: 'slideUp', duration: 0.5 },
      exit: { type: 'fade', duration: 0.35 },
      props: { text: 'New Scene DSL scene', align: 'center', weight: 700, size: 0.08 },
    },
  ],
  paramSchema: [
    { key: 'headline', label: 'Headline', type: 'text', default: 'New Scene DSL scene' },
    { key: 'accent', label: 'Accent colour', type: 'color', default: '#e07a4f' },
    { key: 'cornerRadius', label: 'Corner radius', type: 'number', default: 0.04, min: 0, max: 0.2, step: 0.005 },
  ],
};

/**
 * Starter Mode 3 SVG scene.
 *
 * A single self-contained `<svg>`: the render path has no browser, so this is
 * rasterised by the deterministic SVG interpreter. `{{progress}}` is replaced
 * every frame, which is where the motion comes from.
 */
export const STARTER_COMPONENT_SVG: MotionComponentHtml = {
  version: 1,
  title: 'New SVG scene',
  html: [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920" width="1080" height="1920">',
    '  <defs>',
    '    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">',
    '      <stop offset="0" stop-color="#0f0e0d"/>',
    '      <stop offset="1" stop-color="#181614"/>',
    '    </linearGradient>',
    '  </defs>',
    '  <rect x="0" y="0" width="1080" height="1920" fill="url(#bg)"/>',
    '  <circle cx="540" cy="900" r="{{r}}" fill="none" stroke="{{accent}}" stroke-width="4" opacity="{{progress}}"/>',
    '  <path d="M 300 1180 C 420 1080 660 1080 780 1180" fill="none" stroke="#f3ede4" stroke-width="6" opacity="{{progress}}"/>',
    '  <text x="540" y="880" text-anchor="middle" font-family="\'Bricolage Grotesque\', sans-serif" font-size="96" font-weight="700" fill="#f3ede4" opacity="{{progress}}">New SVG scene</text>',
    '  <text x="540" y="1280" text-anchor="middle" font-family="\'JetBrains Mono\', monospace" font-size="34" letter-spacing="6" fill="{{accent}}" opacity="{{progress}}">MITTIMOTION</text>',
    '</svg>',
  ].join('\n'),
  width: 1080,
  height: 1920,
  paramSchema: [
    { key: 'accent', label: 'Accent colour', type: 'color', default: '#ff6a1a' },
    { key: 'r', label: 'Ring radius', type: 'number', default: 220, min: 40, max: 520, step: 10 },
  ],
};

interface EditorFile {
  path: string;
  code: string;
  /** Mode 1 files are JSON, Mode 2 files are JavaScript, Mode 3 files are SVG. */
  json: boolean;
}

function filesFor(motion: MotionInstance | undefined): EditorFile[] {
  if (!motion) return [];
  if (motion.scriptModule) {
    return motion.scriptModule.files.map((file) => ({ path: file.path, code: file.code, json: false }));
  }
  if (motion.sceneSpec) {
    return [{ path: 'sceneSpec.json', code: JSON.stringify(motion.sceneSpec, null, 2), json: true }];
  }
  if (motion.componentHtml) {
    return [{ path: 'scene.svg', code: motion.componentHtml.html, json: false }];
  }
  return [];
}

/** One-click inserts for the active file's language. */
type Snippet = { label: string; language: 'js' | 'svg'; code: string };

const SNIPPETS: readonly Snippet[] = [
  {
    label: 'Aurora bg',
    language: 'js',
    code: 'mm.bg.aurora(ctx, { from: theme.bgPrimary, to: theme.bgSecondary, accent: params.accent, time: t });',
  },
  {
    label: 'BlurText',
    language: 'js',
    code: 'mm.text.blurReveal(ctx, params.headline || "Headline", { x: mm.stage.cx, y: mm.stage.cy, size: 128, align: "center", progress: Math.min(1, progress * 1.5), color: theme.textPrimary, theme: theme });',
  },
  {
    label: 'Split text',
    language: 'js',
    code: 'mm.text.splitPop(ctx, params.headline || "Headline", { x: mm.stage.cx, y: mm.stage.cy, size: 140, align: "center", progress: progress, mode: "word", theme: theme });',
  },
  {
    label: 'Spotlight card',
    language: 'js',
    code: 'mm.ui.spotlightCard(ctx, { x: mm.stage.cx, y: mm.stage.cy, width: 760, height: 320, kicker: "KICKER", headline: "Card headline", subtitle: "Supporting line", progress: progress, theme: theme });',
  },
  {
    label: 'Code window',
    language: 'js',
    code: 'mm.ui.codeWindow(ctx, { x: mm.stage.cx, y: mm.stage.cy, width: 980, height: 460, filename: "main.ts", language: "ts", code: "export const ship = true;", reveal: "chars", progress: progress, theme: theme });',
  },
  {
    label: 'Ring chart',
    language: 'js',
    code: 'mm.chart.ringProgress(ctx, { x: mm.stage.cx, y: mm.stage.cy, radius: 180, progress: progress, color: params.accent, theme: theme });',
  },
  {
    label: 'SVG path',
    language: 'js',
    code: 'mm.draw.svgPath(ctx, "M 200 600 C 420 380 660 380 880 600", { color: params.accent, width: 6, progress: progress });',
  },
  {
    label: 'Counter',
    language: 'js',
    code: 'mm.text.counter(ctx, { x: mm.stage.cx, y: mm.stage.cy, from: 0, to: 12500, progress: progress, prefix: "$", label: "MRR", color: theme.textPrimary, theme: theme });',
  },
  {
    label: 'Fade group',
    language: 'svg',
    code: '<g opacity="{{progress}}">\n  <circle cx="540" cy="960" r="180" fill="{{accent}}"/>\n</g>',
  },
  {
    label: 'Headline',
    language: 'svg',
    code: '<text x="540" y="960" text-anchor="middle" font-family="\'Bricolage Grotesque\', sans-serif" font-size="104" font-weight="700" fill="#f3ede4" opacity="{{progress}}">Headline</text>',
  },
  {
    label: 'Rule',
    language: 'svg',
    code: '<rect x="240" y="1040" width="600" height="6" rx="3" fill="{{accent}}" opacity="{{progress}}"/>',
  },
  {
    label: 'Gradient',
    language: 'svg',
    code: '<defs>\n  <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">\n    <stop offset="0" stop-color="#ff6a1a"/>\n    <stop offset="1" stop-color="#f0a077"/>\n  </linearGradient>\n</defs>\n<rect x="0" y="0" width="1080" height="1920" fill="url(#g)"/>',
  },
];

export interface CodeStudioPanelProps {
  playhead: number;
  fps: number;
  /** switch the dock to the AI Reel Studio */
  onOpenReelStudio?: () => void;
}

export function CodeStudioPanel({ playhead, fps, onOpenReelStudio }: CodeStudioPanelProps) {
  const { toast } = useToast();
  const setClipProps = useEditorStore((s) => s.setClipProps);
  const applyOps = useEditorStore((s) => s.applyOps);
  const project = useEditorStore((s) => s.project);
  const selectedClipId = useEditorStore((s) => s.selection.clipIds[0]);

  const clip = useMemo(
    () => project.clips.find((entry) => entry.id === selectedClipId),
    [project.clips, selectedClipId],
  );
  const motion = clip?.motion;
  const programmatic = Boolean(motion?.scriptModule || motion?.sceneSpec || motion?.componentHtml);

  const [activePath, setActivePath] = useState<string | null>(null);
  const [draft, setDraft] = useState<string>('');
  const [dirty, setDirty] = useState(false);
  const [issues, setIssues] = useState<MotionValidationIssue[]>([]);
  const [diagnostics, setDiagnostics] = useState<string>('');
  const [verified, setVerified] = useState<boolean | null>(null);
  const [repairing, setRepairing] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const commitTimer = useRef<number | null>(null);

  const files = useMemo(() => filesFor(motion), [motion]);
  const active = files.find((file) => file.path === activePath) ?? files[0] ?? null;

  // Follow the selection: a new clip (or a new payload) resets the buffer.
  useEffect(() => {
    const first = files[0];
    setActivePath(first?.path ?? null);
    setDraft(first?.code ?? '');
    setDirty(false);
    setIssues([]);
    setDiagnostics('');
    setVerified(null);
  }, [clip?.id, motion?.scriptModule, motion?.sceneSpec, motion?.componentHtml]); // eslint-disable-line react-hooks/exhaustive-deps -- payload identity is the reset key

  /** Write one edited file back into the clip: one undoable store update. */
  const commit = useCallback(
    (path: string, code: string, instance: MotionInstance): boolean => {
      if (!clip) return false;
      let next: MotionInstance | null = null;

      if (instance.sceneSpec) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(code);
        } catch (error) {
          setVerified(false);
          setIssues([]);
          setDiagnostics(`sceneSpec.json is not valid JSON — ${error instanceof Error ? error.message : 'parse error'}`);
          return false;
        }
        next = { ...instance, sceneSpec: parsed as MotionSceneSpec };
      } else if (instance.scriptModule) {
        const filesNext: MotionScriptFile[] = instance.scriptModule.files.map((file) =>
          file.path === path ? { ...file, code } : file,
        );
        next = { ...instance, scriptModule: { ...instance.scriptModule, files: filesNext } };
      } else if (instance.componentHtml) {
        // Mode 3: the editor buffer IS the SVG document.
        if (!code.trim()) {
          setVerified(false);
          setIssues([]);
          setDiagnostics('scene.svg is empty — an empty document draws nothing.');
          return false;
        }
        next = { ...instance, componentHtml: { ...instance.componentHtml, html: code } };
      }

      if (!next) return false;
      const ok = setClipProps(clip.id, { motion: next });
      if (!ok) {
        setVerified(false);
        setDiagnostics('The store rejected that edit (see the status line).');
        return false;
      }

      // Re-validate through the compiler's real headless validator so the
      // banner reports frames that actually rendered.
      const duration = Math.max(0.1, clip.duration);
      const report = validateMotionInstance(next, {
        duration,
        width: project.settings.width,
        height: project.settings.height,
        sampleProgress: [0.05, 0.25, 0.5, 0.75, 0.95],
      });
      setVerified(report.ok);
      setIssues(report.issues);
      setDiagnostics(report.diagnostics);
      return true;
    },
    [clip, project.settings.height, project.settings.width, setClipProps],
  );

  /** Debounced hot-reload: typing lands one store update, never one per key. */
  const scheduleCommit = useCallback(
    (path: string, code: string) => {
      if (commitTimer.current !== null) window.clearTimeout(commitTimer.current);
      commitTimer.current = window.setTimeout(() => {
        commitTimer.current = null;
        if (motion) commit(path, code, motion);
      }, DEBOUNCE_MS);
    },
    [commit, motion],
  );

  useEffect(
    () => () => {
      if (commitTimer.current !== null) window.clearTimeout(commitTimer.current);
    },
    [],
  );

  const onEdit = (code: string) => {
    if (!active) return;
    setDraft(code);
    setDirty(true);
    scheduleCommit(active.path, code);
  };

  const commitNow = () => {
    if (!active || !motion) return;
    if (commitTimer.current !== null) {
      window.clearTimeout(commitTimer.current);
      commitTimer.current = null;
    }
    if (commit(active.path, draft, motion)) {
      setDirty(false);
      toast({ message: 'Scene reloaded on the canvas.', tone: 'success' });
    }
  };

  const onEditorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      commitNow();
      return;
    }
    if (event.key === 'Tab') {
      // Real indentation, not a focus jump.
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = `${draft.slice(0, start)}  ${draft.slice(end)}`;
      onEdit(next);
      window.requestAnimationFrame(() => {
        target.selectionStart = start + 2;
        target.selectionEnd = start + 2;
      });
    }
  };

  /** Insert a snippet at the caret of the active file (never replaces content). */
  const insertSnippet = (snippet: Snippet) => {
    const target = textareaRef.current;
    const start = target ? target.selectionStart : draft.length;
    const end = target ? target.selectionEnd : draft.length;
    const paddingBefore = draft.slice(0, start);
    const needsNewline = paddingBefore.length > 0 && !paddingBefore.endsWith('\n');
    const insertion = `${needsNewline ? '\n' : ''}${snippet.code}`;
    const next = `${paddingBefore}${insertion}${draft.slice(end)}`;
    onEdit(next);
    const caret = start + insertion.length;
    window.requestAnimationFrame(() => {
      target?.focus();
      target?.setSelectionRange(caret, caret);
    });
  };

  const createScene = (mode: 'code' | 'dsl' | 'svg') => {
    const instance: MotionInstance =
      mode === 'code'
        ? { templateId: CUSTOM_SCRIPT_TEMPLATE_ID, params: { headline: 'New code scene', accent: '#ff6a1a', speed: 1 }, in: 'easeOut', out: 'easeIn', scriptModule: STARTER_SCENE_MODULE }
        : mode === 'svg'
          ? { templateId: CUSTOM_COMPONENT_TEMPLATE_ID, params: { accent: '#ff6a1a', r: 220 }, in: 'easeOut', out: 'easeIn', componentHtml: STARTER_COMPONENT_SVG }
          : { templateId: CUSTOM_SCENE_TEMPLATE_ID, params: { headline: 'New Scene DSL scene', accent: '#e07a4f', cornerRadius: 0.04 }, in: 'easeOut', out: 'easeIn', sceneSpec: STARTER_SCENE_SPEC };

    const op: AddMotionOp = {
      op: 'add_motion',
      templateId: instance.templateId,
      start: Math.max(0, playhead),
      duration: 5,
      params: instance.params,
      sceneSpec: instance.sceneSpec,
      scriptModule: instance.scriptModule,
      componentHtml: instance.componentHtml,
      label: mode === 'code' ? 'New code scene' : mode === 'svg' ? 'New SVG scene' : 'New Scene DSL scene',
    };
    const applied = applyOps(
      mode === 'code' ? 'Add code scene' : mode === 'svg' ? 'Add SVG scene' : 'Add Scene DSL scene',
      [op],
    );
    if (!applied.changed) {
      toast({ message: 'Could not place the scene on the timeline.', tone: 'danger' });
      return;
    }
    const created = applied.createdClipIds[0];
    if (created) useEditorStore.getState().selectClip(created);
    toast({ message: 'Scene added — edit it here, then Cmd/Ctrl+Enter to reload.', tone: 'success' });
  };

  /** Ask the compiler to repair this scene from the real validator output. */
  const askAiToFix = async () => {
    if (!clip || !motion) return;
    setRepairing(true);
    try {
      const sceneTitle = motion.scriptModule?.title ?? motion.sceneSpec?.title ?? motion.componentHtml?.title ?? clip.label ?? 'motion scene';
      const compiled = await runMotionCompiler({
        prompt: `${sceneTitle}. Repair this scene. Validator said: ${diagnostics || 'frame checks failed'}`,
        durationSec: Math.max(3, Math.min(30, clip.duration)),
        aspect: aspectFor(project.settings.width, project.settings.height),
        engine: motion.scriptModule ? 'code-sdk' : motion.componentHtml ? 'component-svg' : 'scene-dsl',
      });
      const scene = compiled.scenes[0];
      if (!scene) {
        toast({ message: 'The repair pass returned no usable scene.', tone: 'danger' });
        return;
      }
      const next: MotionInstance = scene.scriptModule
        ? { ...motion, templateId: CUSTOM_SCRIPT_TEMPLATE_ID, scriptModule: scene.scriptModule }
        : scene.componentHtml
          ? { ...motion, templateId: CUSTOM_COMPONENT_TEMPLATE_ID, componentHtml: scene.componentHtml }
          : scene.sceneSpec
            ? { ...motion, templateId: CUSTOM_SCENE_TEMPLATE_ID, sceneSpec: scene.sceneSpec }
            : motion;
      if (next === motion) {
        toast({ message: 'The repair pass returned no usable scene.', tone: 'danger' });
        return;
      }
      if (!setClipProps(clip.id, { motion: next })) {
        toast({ message: 'The repaired scene was rejected by the store.', tone: 'danger' });
        return;
      }
      toast({ message: 'Scene repaired and reloaded.', tone: 'success' });
    } catch (error) {
      toast({
        message: `Repair failed: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'danger',
      });
    } finally {
      setRepairing(false);
    }
  };

  if (!programmatic) {
    return (
      <div className="panelstack">
        <p className="panelnote">
          {clip
            ? 'The selected clip is not a programmatic scene. Create one to edit real JavaScript or Scene-DSL here.'
            : 'Select a motion clip on the timeline, or create a new programmatic scene.'}
        </p>
        <div className="aidirector__row">
          <Button variant="primary" size="sm" iconLeft={<IconPlus size={14} />} onClick={() => createScene('code')}>
            New code scene
          </Button>
          <Button variant="secondary" size="sm" iconLeft={<IconPlus size={14} />} onClick={() => createScene('dsl')}>
            New Scene DSL
          </Button>
          <Button variant="secondary" size="sm" iconLeft={<IconPlus size={14} />} onClick={() => createScene('svg')}>
            New SVG scene
          </Button>
        </div>
        {onOpenReelStudio ? (
          <Button variant="ghost" size="sm" onClick={onOpenReelStudio}>
            Generate a whole reel instead
          </Button>
        ) : null}
      </div>
    );
  }

  const lines = draft.split('\n');
  const snippetLanguage: Snippet['language'] | null = motion?.componentHtml
    ? 'svg'
    : motion?.scriptModule
      ? 'js'
      : null;
  const snippets = snippetLanguage ? SNIPPETS.filter((snippet) => snippet.language === snippetLanguage) : [];

  return (
    <div className="panelstack">
      <div className="panel-blockhead">
        <span className="t-eyebrow">{motion?.scriptModule ? 'Code SDK module' : motion?.componentHtml ? 'SVG scene' : 'Scene DSL'}</span>
        <span className="t-mono">
          {dirty ? 'unsaved' : 'synced'} · {files.length} file{files.length === 1 ? '' : 's'}
        </span>
      </div>

      {snippets.length > 0 ? (
        <div className="chips" role="group" aria-label="Insert a snippet">
          <span className="t-meta" style={{ alignSelf: 'center', marginRight: 4 }}>
            Insert
          </span>
          {snippets.map((snippet) => (
            <button
              key={snippet.label}
              type="button"
              className="chip"
              title={snippet.code}
              onClick={() => insertSnippet(snippet)}
            >
              + {snippet.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="chips" role="tablist" aria-label="Scene files">
        {files.map((file) => (
          <button
            key={file.path}
            type="button"
            role="tab"
            aria-selected={(active?.path ?? '') === file.path}
            className={`chip ${(active?.path ?? '') === file.path ? 'is-checked' : ''}`.trim()}
            onClick={() => {
              setActivePath(file.path);
              setDraft(file.code);
              setDirty(false);
            }}
          >
            {file.path}
          </button>
        ))}
      </div>

      <div
        style={{
          display: 'flex',
          border: '1px solid var(--line)',
          borderRadius: 'var(--radius-xs)',
          background: 'var(--surface-1)',
          overflow: 'hidden',
        }}
      >
        <pre
          aria-hidden="true"
          className="t-mono"
          style={{
            margin: 0,
            padding: '10px 6px',
            textAlign: 'right',
            color: 'var(--fg-faint)',
            fontSize: 10,
            lineHeight: '16px',
            userSelect: 'none',
            background: 'var(--surface-2)',
          }}
        >
          {lines.map((_, index) => `${index + 1}`).join('\n')}
        </pre>
        <textarea
          ref={textareaRef}
          className="t-mono"
          aria-label={`Edit ${active?.path ?? 'scene'}`}
          spellCheck={false}
          value={draft}
          onChange={(event) => onEdit(event.target.value)}
          onKeyDown={onEditorKeyDown}
          rows={14}
          style={{
            flex: 1,
            minWidth: 0,
            border: 0,
            outline: 'none',
            resize: 'vertical',
            padding: '10px 10px',
            background: 'transparent',
            color: 'var(--fg)',
            fontSize: 11,
            lineHeight: '16px',
            tabSize: 2,
            whiteSpace: 'pre',
            overflowX: 'auto',
          }}
        />
      </div>

      <div className="aidirector__row">
        <Button
          variant="primary"
          size="sm"
          disabled={!dirty}
          onClick={commitNow}
        >
          {dirty ? 'Reload scene (Ctrl+Enter)' : 'Reloaded'}
        </Button>
        <Button
          variant="ghost"
          size="sm"
          iconLeft={<IconRefresh size={13} />}
          onClick={() => {
            if (!active) return;
            setDraft(active.code);
            setDirty(false);
          }}
        >
          Revert file
        </Button>
      </div>

      {verified === true ? (
        <div className="aidirector__notice" role="status">
          <IconCheck size={14} />
          <p>
            Verified @ {fps}fps · 0 errors · {issues.length} open issue{issues.length === 1 ? '' : 's'}
          </p>
        </div>
      ) : verified === false ? (
        <div className="aidirector__issue" role="alert">
          <p className="aidirector__issue-title">Frame check failed</p>
          <p className="aidirector__issue-body">
            {diagnostics || 'The scene did not render cleanly on all sampled frames.'}
          </p>
          {issues.length > 0 ? (
            <ul className="aidirector__notes">
              {issues.slice(0, 4).map((issue, index) => (
                <li key={`${issue.kind}-${issue.frame}-${index}`} className="t-mono">
                  frame {issue.frame} · {issue.kind} · {issue.message}
                </li>
              ))}
            </ul>
          ) : null}
          <Button
            variant="secondary"
            size="sm"
            disabled={repairing}
            onClick={() => void askAiToFix()}
          >
            {repairing ? 'Asking the model...' : 'Ask AI to fix / refine scene'}
          </Button>
        </div>
      ) : (
        <p className="panelnote" style={{ display: 'flex', alignItems: 'flex-start', gap: 6 }}>
          <IconAlert size={13} />
          Edit and reload to run the real 5-frame validator on this scene.
        </p>
      )}
    </div>
  );
}