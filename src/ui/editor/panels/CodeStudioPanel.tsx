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
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  type AddMotionOp,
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

const STARTER_SCENE_MODULE: MotionScriptModule = {
  version: 1,
  title: 'New code scene',
  entry: 'masterComposition.js',
  files: [
    {
      path: 'theme.js',
      role: 'theme',
      code: ['export const theme = {', "  bgPrimary: '#0f0e0d',", "  textPrimary: '#f3ede4',", "  accent: '#e07a4f',", '};', ''].join('\n'),
    },
    {
      path: 'helpers.js',
      role: 'helpers',
      code: ['export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));', ''].join('\n'),
    },
    {
      path: 'scenes/scene1.js',
      role: 'scene',
      code: [
        '/** One scene: draw the headline, then the accent rule. */',
        'export function scene1(ctx, t, theme) {',
        '  const progress = clamp(t / 1.2, 0, 1);',
        '  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);',
        '  ctx.fillStyle = theme.bgPrimary;',
        '  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);',
        '  ctx.fillStyle = theme.accent;',
        '  ctx.fillRect(0, 0, ctx.canvas.width * progress, 6);',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: 'masterComposition.js',
      role: 'entry',
      code: [
        "import { scene1 } from './scenes/scene1.js';",
        '',
        'export const composition = {',
        '  scenes: [{ id: "scene1", title: "New code scene", run: scene1 }],',
        '};',
        '',
      ].join('\n'),
    },
  ],
  paramSchema: [
    { key: 'headline', label: 'Headline', type: 'text', default: 'New code scene' },
    { key: 'accent', label: 'Accent colour', type: 'color', default: '#e07a4f' },
    { key: 'speed', label: 'Speed', type: 'number', default: 1, min: 0.25, max: 4, step: 0.25 },
  ],
  scenes: [{ id: 'scene1', title: 'New code scene', start: 0, duration: 5 }],
};

const STARTER_SCENE_SPEC: MotionSceneSpec = {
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

interface EditorFile {
  path: string;
  code: string;
  /** Mode 1 files are JSON, Mode 2 files are JavaScript. */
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
  return [];
}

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
  const programmatic = Boolean(motion?.scriptModule || motion?.sceneSpec);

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
  }, [clip?.id, motion?.scriptModule, motion?.sceneSpec]); // eslint-disable-line react-hooks/exhaustive-deps -- payload identity is the reset key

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

  const createScene = (mode: 'code' | 'dsl') => {
    const instance: MotionInstance =
      mode === 'code'
        ? { templateId: CUSTOM_SCRIPT_TEMPLATE_ID, params: { headline: 'New code scene', accent: '#e07a4f', speed: 1 }, in: 'easeOut', out: 'easeIn', scriptModule: STARTER_SCENE_MODULE }
        : { templateId: CUSTOM_SCENE_TEMPLATE_ID, params: { headline: 'New Scene DSL scene', accent: '#e07a4f', cornerRadius: 0.04 }, in: 'easeOut', out: 'easeIn', sceneSpec: STARTER_SCENE_SPEC };

    const op: AddMotionOp = {
      op: 'add_motion',
      templateId: instance.templateId,
      start: Math.max(0, playhead),
      duration: mode === 'code' ? 5 : 5,
      params: instance.params,
      sceneSpec: instance.sceneSpec,
      scriptModule: instance.scriptModule,
      label: mode === 'code' ? 'New code scene' : 'New Scene DSL scene',
    };
    const applied = applyOps(mode === 'code' ? 'Add code scene' : 'Add Scene DSL scene', [op]);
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
      const sceneTitle = motion.scriptModule?.title ?? motion.sceneSpec?.title ?? clip.label ?? 'motion scene';
      const compiled = await runMotionCompiler({
        prompt: `${sceneTitle}. Repair this scene. Validator said: ${diagnostics || 'frame checks failed'}`,
        durationSec: Math.max(3, Math.min(30, clip.duration)),
        aspect: aspectFor(project.settings.width, project.settings.height),
        engine: motion.scriptModule ? 'code-sdk' : 'scene-dsl',
      });
      const scene = compiled.scenes[0];
      const repaired = scene?.scriptModule ?? scene?.sceneSpec;
      if (!scene || !repaired) {
        toast({ message: 'The repair pass returned no usable scene.', tone: 'danger' });
        return;
      }
      const next: MotionInstance = scene.scriptModule
        ? { ...motion, templateId: CUSTOM_SCRIPT_TEMPLATE_ID, scriptModule: scene.scriptModule }
        : { ...motion, templateId: CUSTOM_SCENE_TEMPLATE_ID, sceneSpec: scene.sceneSpec };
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

  return (
    <div className="panelstack">
      <div className="panel-blockhead">
        <span className="t-eyebrow">{motion?.scriptModule ? 'Code SDK module' : 'Scene DSL'}</span>
        <span className="t-mono">
          {dirty ? 'unsaved' : 'synced'} · {files.length} file{files.length === 1 ? '' : 's'}
        </span>
      </div>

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