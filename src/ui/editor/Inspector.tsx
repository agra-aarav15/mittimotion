import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import {
  Button,
  EmptyState,
  Field,
  IconButton,
  SelectInput,
  Slider,
  TextInput,
  Toggle,
  Tooltip,
  formatDuration,
  useToast,
} from '@/ui/primitives';
import type {
  AnimatableProp,
  BlendMode,
  ChromaKey,
  ChromaKeyColor,
  Clip,
  EaseName,
  Grade,
  Keyframe,
  Mask,
  MaskShape,
  MotionParamSchema,
  RgbTriple,
  SpeedPoint,
  TrackAudio,
} from '@/core/types';
import { resolveGrade, resolveTrackAudio } from '@/core/types';
import { sampleKeyframes } from '@/core/keyframes';
import { useEditorStore } from '@/core/store';
import { getMotionCatalog } from '@/motion/catalog';
import { buildSpeedRampTable, integrateRate } from '@/core/render/speed';
import { LOOKS } from '@/core/catalog/looks';
import {
  IconChevronDown,
  IconDuplicate,
  IconKeyframe,
  IconPlus,
  IconRefresh,
  IconScissors,
  IconTrash,
  IconWand,
} from '@/ui/icons';
import {
  ANIMATABLE_PROPS,
  BLEND_MODES,
  CHROMA_COLORS,
  DEFAULT_CHROMA,
  DEFAULT_MASK,
  EASE_OPTIONS,
  GRADE_LIMITS,
  MASK_SHAPES,
  RAMP_PRESETS,
  defaultAnimValue,
  formatTriple,
  formatUnits,
  insertRampPoint,
  isChromaActive,
  isRenderedProp,
  cssToken,
  localTimeFor,
  normaliseChroma,
  normaliseMask,
  normaliseRampPoints,
  prepareCanvas,
  removeRampPoint,
  replaceKeyframe,
  roundTo,
  tripleToWheel,
  updateRampPoint,
  upsertKeyframe,
  wheelToTriple,
} from './inspectorMath';
import './editor.css';
import './Inspector.css';

// ---------------------------------------------------------------------------
// looks catalog (the panel degrades to a local row when the catalog is absent)
// ---------------------------------------------------------------------------

interface LookEntry {
  id: string;
  name: string;
  grade: Partial<Grade>;
}

/**
 * Fallback looks. `src/core/catalog/looks.ts` is the real catalog (18 looks,
 * grouped cinematic/film/vintage/clean/bold); this local row keeps the chip row
 * honest if that module is ever missing or fails to load.
 */
const FALLBACK_LOOKS: LookEntry[] = [
  {
    id: 'teal-ember',
    name: 'Teal Ember',
    grade: { temperature: -0.14, contrast: 1.12, vibrance: 1.04, vignette: 0.18 },
  },
  {
    id: 'amber-cinema',
    name: 'Amber Cinema',
    grade: { temperature: 0.24, contrast: 1.08, gain: { r: 1.05, g: 1.01, b: 0.94 }, vignette: 0.14 },
  },
  {
    id: 'golden-reel',
    name: 'Golden Reel',
    grade: { temperature: 0.16, fade: 0.05, grain: 0.12 },
  },
  {
    id: 'cold-steel',
    name: 'Cold Steel',
    grade: { temperature: -0.3, contrast: 1.16, saturation: 0.88, vignette: 0.12 },
  },
  {
    id: 'punch-pop',
    name: 'Punch Pop',
    grade: { contrast: 1.2, saturation: 1.18, vibrance: 1.12, sharpen: 0.12 },
  },
];

let looksCatalog: LookEntry[] | null = null;

function loadLooks(): LookEntry[] {
  if (looksCatalog) return looksCatalog;
  try {
    looksCatalog = Array.isArray(LOOKS) && LOOKS.length > 0
      ? LOOKS.map((look) => ({ id: look.id, name: look.name, grade: { ...look.grade } }))
      : FALLBACK_LOOKS;
  } catch {
    looksCatalog = FALLBACK_LOOKS;
  }
  return looksCatalog;
}

/** Merge a look's grade onto a clip grade, keeping the look id for the chip row. */
function gradeForLook(current: Partial<Grade> | undefined, look: LookEntry): Partial<Grade> {
  return { ...resolveGrade(current), ...look.grade, look: look.id };
}

// ---------------------------------------------------------------------------
// component
// ---------------------------------------------------------------------------

export interface InspectorProps {
  /** the real store clip for the current selection */
  clip?: Clip;
  playhead: number;
  fps: number;
  /** opens the Motion workspace's Code Studio for a programmatic scene */
  onOpenCodeStudio?: () => void;
}

type TabId = 'video' | 'color' | 'speed' | 'animation' | 'audio' | 'mask';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'video', label: 'Video' },
  { id: 'color', label: 'Color' },
  { id: 'speed', label: 'Speed' },
  { id: 'animation', label: 'Anim' },
  { id: 'audio', label: 'Audio' },
  { id: 'mask', label: 'Mask' },
];

const OPEN_SECTIONS = new Set<string>();

/** Last tab the session looked at; the inspector reopens where you left it. */
let lastTab: TabId = 'video';

const GRADE_SLIDERS: Array<{ key: keyof typeof GRADE_LIMITS; label: string; note: string }> = [
  { key: 'exposure', label: 'Exposure', note: 'stops' },
  { key: 'contrast', label: 'Contrast', note: '1.00 neutral' },
  { key: 'saturation', label: 'Saturation', note: '1.00 neutral' },
  { key: 'vibrance', label: 'Vibrance', note: 'skin-safe' },
  { key: 'temperature', label: 'Temperature', note: 'cool to warm' },
  { key: 'tint', label: 'Tint', note: 'green to magenta' },
  { key: 'hue', label: 'Hue', note: 'degrees' },
  { key: 'highlights', label: 'Highlights', note: 'recover or lift' },
  { key: 'shadows', label: 'Shadows', note: 'crush or open' },
  { key: 'whites', label: 'Whites', note: 'clip point' },
  { key: 'blacks', label: 'Blacks', note: 'toe' },
];

const FILM_SLIDERS: Array<{ key: keyof typeof GRADE_LIMITS; label: string; note: string }> = [
  { key: 'vignette', label: 'Vignette', note: 'corner falloff' },
  { key: 'grain', label: 'Grain', note: 'film texture' },
  { key: 'fade', label: 'Fade', note: 'milky blacks' },
  { key: 'sharpen', label: 'Sharpen', note: 'edge contrast' },
];

const WHEELS: Array<{ key: 'lift' | 'gamma' | 'gain'; label: string; note: string }> = [
  { key: 'lift', label: 'Lift', note: 'shadows' },
  { key: 'gamma', label: 'Gamma', note: 'midtones' },
  { key: 'gain', label: 'Gain', note: 'highlights' },
];

/**
 * Right inspector for the selected clip. Every control writes through to the
 * store, so edits are real, undoable and visible in the compositor. Tabs keep
 * related controls together; each tab remembers its own collapse state and the
 * strip reopens on the last tab you used.
 */
export function Inspector({ clip, playhead, fps, onOpenCodeStudio }: InspectorProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const setClipProps = useEditorStore((s) => s.setClipProps);
  const setClipGrade = useEditorStore((s) => s.setClipGrade);
  const setClipMask = useEditorStore((s) => s.setClipMask);
  const setClipChroma = useEditorStore((s) => s.setClipChroma);
  const setClipBlend = useEditorStore((s) => s.setClipBlend);
  const setClipSpeedRamp = useEditorStore((s) => s.setClipSpeedRamp);
  const splitClip = useEditorStore((s) => s.splitClip);
  const duplicateClip = useEditorStore((s) => s.duplicateClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);
  const updateTrackAudio = useEditorStore((s) => s.updateTrackAudio);
  const setTrackState = useEditorStore((s) => s.setTrackState);
  const seekStore = useEditorStore((s) => s.seek);

  const [tab, setTab] = useState<TabId>(lastTab);

  const clipId = clip?.id ?? null;

  // ---- shared commit helpers ---------------------------------------------

  const commit = useCallback(
    (props: Partial<Clip>): boolean => {
      if (!clipId) return false;
      const ok = setClipProps(clipId, props);
      if (!ok) toast('The edit was rejected — the status line has the warnings.');
      return ok;
    },
    [clipId, setClipProps, toast],
  );

  const commitGrade = useCallback(
    (patch: Partial<Grade> | null) => {
      if (clipId) setClipGrade(clipId, patch);
    },
    [clipId, setClipGrade],
  );

  // ---- empty state: sequence stats, no fake clip controls -----------------

  if (!clip) {
    return (
      <aside className="edinspect" aria-label="Inspector">
        <div className="edinspect__head">
          <div className="edinspect__titles">
            <p className="t-eyebrow">Sequence properties</p>
            <h2 className="edinspect__title">{project.name || 'Master Sequence'}</h2>
          </div>
        </div>
        <div className="edinspect__body">
          <div className="edinspect__section">
            <div className="edinspect__row-title t-eyebrow">Canvas &amp; resolution</div>
            <div className="edinspect__props-grid">
              <div className="edinspect__prop-item">
                <span className="t-meta">Dimensions</span>
                <span className="t-mono">{project.settings.width} × {project.settings.height}</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">Timeline FPS</span>
                <span className="t-mono">{project.settings.fps} FPS</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">Audio master</span>
                <span className="t-mono">{project.settings.sampleRate} Hz</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">Render engine</span>
                <span className="t-mono">Canvas2D</span>
              </div>
            </div>
          </div>

          <div className="edinspect__section">
            <div className="edinspect__row-title t-eyebrow">Sequence overview</div>
            <div className="edinspect__props-grid">
              <div className="edinspect__prop-item">
                <span className="t-meta">Total cuts</span>
                <span className="t-mono">{project.clips.length} Clips</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">Tracks</span>
                <span className="t-mono">{project.tracks.length} Active</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">Media</span>
                <span className="t-mono">{project.media.length} Assets</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">Markers</span>
                <span className="t-mono">{project.markers.length} Set</span>
              </div>
            </div>
          </div>

          <EmptyState
            variant="inline"
            kicker="Selection"
            title="No clip selected"
            body="Click a clip on the timeline to edit its transform, colour, speed, keyframes, audio and mask here."
          />
        </div>
      </aside>
    );
  }

  const track = project.tracks.find((item) => item.id === clip.trackId);
  const localTime = localTimeFor(clip, playhead, fps);
  const inClip = playhead > clip.start && playhead < clip.start + clip.duration;

  const selectTab = (next: TabId) => {
    lastTab = next;
    setTab(next);
  };

  const splitAtPlayhead = () => {
    if (!inClip) {
      toast('Move the playhead inside the clip to split it.');
      return;
    }
    const newId = splitClip(clip.id, playhead);
    if (newId) toast('Clip split at the playhead.');
    else toast('The split was rejected — the piece would be too short.');
  };

  return (
    <aside className="edinspect" aria-label="Inspector">
      <header className="edinspect__head">
        <div className="edinspect__titles">
          <p className="t-eyebrow">Inspector</p>
          <h2 className="edinspect__title" title={clip.label ?? clip.kind}>
            {clip.label ?? clip.kind}
          </h2>
          <p className="edinspect__meta t-mono">
            {clip.kind} · {formatDuration(clip.duration)} · starts {formatDuration(clip.start)}
          </p>
        </div>
        <Tooltip label="Reset transform" side="left">
          <IconButton
            label="Reset transform"
            size="sm"
            icon={<IconRefresh size={14} />}
            onClick={() => commit({ transform: { x: 0, y: 0, scale: 1, rotation: 0 } })}
          />
        </Tooltip>
      </header>

      <div
        className="edinsp__tabs"
        role="tablist"
        aria-label="Inspector sections"
        onKeyDown={(event) => {
          const index = TABS.findIndex((entry) => entry.id === tab);
          if (index < 0) return;
          let next = index;
          if (event.key === 'ArrowRight') next = (index + 1) % TABS.length;
          else if (event.key === 'ArrowLeft') next = (index - 1 + TABS.length) % TABS.length;
          else if (event.key === 'Home') next = 0;
          else if (event.key === 'End') next = TABS.length - 1;
          else return;
          event.preventDefault();
          selectTab(TABS[next].id);
          const target = event.currentTarget.querySelector<HTMLButtonElement>(`#edinsp-tab-${TABS[next].id}`);
          target?.focus();
        }}
      >
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            id={`edinsp-tab-${entry.id}`}
            aria-selected={tab === entry.id}
            aria-controls="edinsp-panel"
            tabIndex={tab === entry.id ? 0 : -1}
            className={`edinsp__tab ${tab === entry.id ? 'is-active' : ''}`.trim()}
            onClick={() => selectTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div
        className="edinspect__body"
        role="tabpanel"
        id="edinsp-panel"
        aria-labelledby={`edinsp-tab-${tab}`}
      >
        {tab === 'video' ? (
          <VideoPanel clip={clip} commit={commit} setClipBlend={setClipBlend} />
        ) : null}
        {tab === 'color' ? <ColorPanel clip={clip} commitGrade={commitGrade} /> : null}
        {tab === 'speed' ? (
          <SpeedPanel clip={clip} commit={commit} setClipSpeedRamp={setClipSpeedRamp} />
        ) : null}
        {tab === 'animation' ? (
          <AnimationPanel
            clip={clip}
            playhead={playhead}
            fps={fps}
            localTime={localTime}
            commit={commit}
            onSeek={seekStore}
          />
        ) : null}
        {tab === 'audio' ? (
          <AudioPanel
            clip={clip}
            commit={commit}
            track={track}
            updateTrackAudio={updateTrackAudio}
            onTrackMute={(trackId, muted) => setTrackState(trackId, { muted })}
          />
        ) : null}
        {tab === 'mask' ? (
          <MaskPanel clip={clip} setClipMask={setClipMask} setClipChroma={setClipChroma} />
        ) : null}

        {/* Motion clips carry their own parameter schema (template params,
            Scene-DSL paramSchema or a Code-SDK module paramSchema). It stays
            visible on every tab so a motion clip is never a dead end. */}
        {clip.motion ? (
          <MotionParamsSection clip={clip} commit={commit} onOpenCodeStudio={onOpenCodeStudio} />
        ) : null}
      </div>

      <footer className="edinspect__foot">
        <Tooltip label={inClip ? 'Split at the playhead' : 'Move the playhead inside the clip first'} side="top">
          <Button
            size="sm"
            variant="ghost"
            iconLeft={<IconScissors size={13} />}
            disabled={!inClip}
            onClick={splitAtPlayhead}
          >
            Split
          </Button>
        </Tooltip>
        <Button size="sm" variant="ghost" iconLeft={<IconDuplicate size={13} />} onClick={() => duplicateClip(clip.id)}>
          Duplicate
        </Button>
        <span className="u-spacer" />
        <Button
          size="sm"
          variant="ghost"
          className="is-danger"
          iconLeft={<IconTrash size={13} />}
          onClick={() => {
            if (deleteClip(clip.id)) toast('Clip deleted.');
          }}
        >
          Delete
        </Button>
      </footer>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// shared layout pieces
// ---------------------------------------------------------------------------

function InspectSection({
  id,
  title,
  meta,
  defaultOpen = true,
  children,
}: {
  id: string;
  title: string;
  meta?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(() => (OPEN_SECTIONS.has(id) ? true : defaultOpen));
  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) OPEN_SECTIONS.add(id);
    else OPEN_SECTIONS.delete(id);
  };
  return (
    <section className="isection">
      <div className="isection__headwrap">
        <button
          type="button"
          className="isection__head"
          aria-expanded={open}
          onClick={toggle}
        >
          <IconChevronDown size={12} className={`isection__chev ${open ? '' : 'is-collapsed'}`.trim()} />
          <span className="isection__title">{title}</span>
        </button>
        {meta ? <span className="isection__meta t-mono">{meta}</span> : null}
      </div>
      {open ? <div className="isection__body">{children}</div> : null}
    </section>
  );
}

function ControlRow({
  label,
  value,
  children,
}: {
  label: string;
  value: string;
  children: ReactNode;
}) {
  return (
    <div className="icontrol">
      <div className="irow">
        <span className="irow__label">{label}</span>
        <span className="irow__value t-mono">{value}</span>
      </div>
      {children}
    </div>
  );
}

function GridButton({
  active,
  onClick,
  children,
  ariaLabel,
}: {
  /** omit for an action chip that is not a toggle */
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      className={`edinsp__chip ${active ? 'is-active' : ''}`.trim()}
      {...(active === undefined ? {} : { 'aria-pressed': active })}
      aria-label={ariaLabel}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** Editable number field that commits on blur / Enter, not on every keystroke. */
function NumberField({
  label,
  value,
  onCommit,
  min,
  max,
  step = 1,
  format,
  ariaLabel,
}: {
  label: string;
  value: number;
  onCommit: (next: number) => void;
  min?: number;
  max?: number;
  step?: number;
  format?: (value: number) => number;
  ariaLabel?: string;
}) {
  const shown = format ? format(value) : roundTo(value, 3);
  const [draft, setDraft] = useState(String(shown));
  useEffect(() => {
    setDraft(String(shown));
  }, [shown]);

  const submit = () => {
    const parsed = Number(draft);
    if (!Number.isFinite(parsed)) {
      setDraft(String(shown));
      return;
    }
    const next = roundTo(parsed, 3);
    if (next === shown) return;
    onCommit(next);
  };

  return (
    <Field label={label}>
      <TextInput
        mono
        type="number"
        value={draft}
        min={min}
        max={max}
        step={step}
        aria-label={ariaLabel ?? label}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={submit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.currentTarget.blur();
          }
        }}
      />
    </Field>
  );
}

// ---------------------------------------------------------------------------
// Motion graphics & parameters
// ---------------------------------------------------------------------------

/** Every parameter a motion clip exposes, from the most specific source first. */
function motionParamSchema(clip: Clip): MotionParamSchema[] {
  const motion = clip.motion;
  if (!motion) return [];
  const own = motion.scriptModule?.paramSchema ?? motion.sceneSpec?.paramSchema;
  if (own && own.length > 0) return own;
  const entry = getMotionCatalog().find((item) => item.id === motion.templateId);
  return entry?.params ?? [];
}

/** `<input type="color">` only accepts `#rrggbb`; otherwise keep the swatch usable. */
function safeHex(value: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value : '#e07a4f';
}

function ParamTextField({
  entry,
  value,
  onCommit,
}: {
  entry: MotionParamSchema;
  value: string;
  onCommit: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    setDraft(value);
  }, [value]);

  return (
    <Field label={entry.label}>
      <TextInput
        value={draft}
        aria-label={entry.label}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft !== value) onCommit(draft);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </Field>
  );
}

/**
 * Dynamic controls for whatever a motion clip declares: its template's params,
 * a Scene-DSL `paramSchema`, or a Code-SDK module `paramSchema`. Every write is
 * one `commit` — so one undo step, exactly like the rest of the Inspector.
 */
function MotionParamsSection({
  clip,
  commit,
  onOpenCodeStudio,
}: {
  clip: Clip;
  commit: (props: Partial<Clip>) => boolean;
  onOpenCodeStudio?: () => void;
}) {
  const motion = clip.motion;
  const schema = useMemo(() => motionParamSchema(clip), [clip]);
  const [drafts, setDrafts] = useState<Record<string, number>>({});

  useEffect(() => {
    setDrafts({});
  }, [clip.id]);

  if (!motion) return null;

  const programmatic = Boolean(motion.sceneSpec || motion.scriptModule);
  const engineLabel = motion.scriptModule ? 'Code SDK' : motion.sceneSpec ? 'Scene DSL' : motion.templateId;

  const setParam = (key: string, value: string | number | boolean) => {
    commit({ motion: { ...motion, params: { ...motion.params, [key]: value } } });
  };
  const setEase = (edge: 'in' | 'out', value: EaseName) => {
    commit({ motion: { ...motion, [edge]: value } });
  };

  return (
    <InspectSection
      id="motion.params"
      title="Motion graphics & parameters"
      meta={`${engineLabel} · ${schema.length} params`}
    >
      {schema.length === 0 ? (
        <p className="isection__note">
          This motion graphic declares no adjustable parameters. Its entrance, exit and timing are still editable below.
        </p>
      ) : null}

      {schema.map((entry) => {
        const raw = motion.params[entry.key];
        const value = raw === undefined ? entry.default : raw;

        if (entry.type === 'boolean') {
          return (
            <Toggle
              key={entry.key}
              checked={Boolean(value)}
              label={entry.label}
              onChange={(next) => setParam(entry.key, next)}
            />
          );
        }

        if (entry.type === 'select') {
          return (
            <Field key={entry.key} label={entry.label}>
              <SelectInput
                value={String(value)}
                aria-label={entry.label}
                onChange={(event) => setParam(entry.key, event.target.value)}
              >
                {(entry.options ?? []).map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </SelectInput>
            </Field>
          );
        }

        if (entry.type === 'color') {
          return (
            <Field key={entry.key} label={entry.label}>
              <input
                className="edinsp__color"
                type="color"
                value={safeHex(String(value))}
                aria-label={entry.label}
                onChange={(event) => setParam(entry.key, event.target.value)}
              />
            </Field>
          );
        }

        if (entry.type === 'number') {
          const min = entry.min ?? 0;
          const max = entry.max ?? 1;
          const step = entry.step ?? 0.01;
          const numeric = typeof value === 'number' ? value : Number(value);
          const current = Number.isFinite(numeric) ? numeric : min;
          const shown = drafts[entry.key] ?? current;
          return (
            <ControlRow key={entry.key} label={entry.label} value={String(roundTo(shown, 3))}>
              <Slider
                ariaLabel={entry.label}
                value={shown}
                min={min}
                max={max}
                step={step}
                onChange={(next) => setDrafts((all) => ({ ...all, [entry.key]: next }))}
                onCommit={(next) => setParam(entry.key, next)}
                hideValue
              />
            </ControlRow>
          );
        }

        return (
          <ParamTextField
            key={entry.key}
            entry={entry}
            value={String(value)}
            onCommit={(next) => setParam(entry.key, next)}
          />
        );
      })}

      <div className="ifields">
        <Field label="In ease">
          <SelectInput
            value={motion.in}
            aria-label="Entrance easing"
            onChange={(event) => setEase('in', event.target.value as EaseName)}
          >
            {EASE_OPTIONS.map((ease) => (
              <option key={ease.id} value={ease.id}>
                {ease.label}
              </option>
            ))}
          </SelectInput>
        </Field>
        <Field label="Out ease">
          <SelectInput
            value={motion.out}
            aria-label="Exit easing"
            onChange={(event) => setEase('out', event.target.value as EaseName)}
          >
            {EASE_OPTIONS.map((ease) => (
              <option key={ease.id} value={ease.id}>
                {ease.label}
              </option>
            ))}
          </SelectInput>
        </Field>
      </div>

      <p className="isection__note t-mono">
        {formatUnits(clip.duration, 2, 's')} long · starts {formatDuration(clip.start)} · ends{' '}
        {formatDuration(clip.start + clip.duration)}
      </p>

      {programmatic ? (
        onOpenCodeStudio ? (
          <Button
            variant="secondary"
            size="sm"
            block
            iconLeft={<IconWand size={13} />}
            onClick={onOpenCodeStudio}
          >
            Edit in Code Studio
          </Button>
        ) : (
          <p className="isection__note">
            This scene is programmatic — open Motion → Code Studio to edit its source, or edit its parameters here.
          </p>
        )
      ) : null}
    </InspectSection>
  );
}

// ---------------------------------------------------------------------------
// Video
// ---------------------------------------------------------------------------

const VIDEO_PRESETS: Array<{ id: string; label: string; x: number; y: number }> = [
  { id: 'tl', label: 'Top left', x: -0.3, y: -0.3 },
  { id: 'tr', label: 'Top right', x: 0.3, y: -0.3 },
  { id: 'c', label: 'Centre', x: 0, y: 0 },
  { id: 'bl', label: 'Bottom left', x: -0.3, y: 0.3 },
  { id: 'br', label: 'Bottom right', x: 0.3, y: 0.3 },
];

function VideoPanel({
  clip,
  commit,
  setClipBlend,
}: {
  clip: Clip;
  commit: (props: Partial<Clip>) => boolean;
  setClipBlend: (clipId: string, blend: BlendMode) => boolean;
}) {
  const frame = useEditorStore((s) => s.project.settings);

  const [x, setX] = useState(() => Math.round(clip.transform.x));
  const [y, setY] = useState(() => Math.round(clip.transform.y));
  const [scale, setScale] = useState(() => Math.round(clip.transform.scale * 100));
  const [rotation, setRotation] = useState(() => Math.round(clip.transform.rotation));
  const [opacity, setOpacity] = useState(() => Math.round(clip.opacity * 100));

  useEffect(() => {
    setX(Math.round(clip.transform.x));
    setY(Math.round(clip.transform.y));
    setScale(Math.round(clip.transform.scale * 100));
    setRotation(Math.round(clip.transform.rotation));
    setOpacity(Math.round(clip.opacity * 100));
  }, [clip.id]); // eslint-disable-line react-hooks/exhaustive-deps -- reload on a new selection only

  const commitTransform = (patch: Partial<{ x: number; y: number; scale: number; rotation: number }>) =>
    commit({ transform: { x, y, scale: scale / 100, rotation, ...patch } });

  const blend: BlendMode = clip.blend ?? 'normal';

  return (
    <>
      <InspectSection id="video.transform" title="Transform" meta="px · % · deg">
        <div className="irow">
          <span className="irow__label">Position</span>
          <span className="irow__value t-mono">
            {x}, {y} px
          </span>
        </div>
        <div className="ifields">
          <NumberField
            label="X"
            value={x}
            ariaLabel="Position X"
            onCommit={(next) => {
              setX(next);
              commitTransform({ x: next });
            }}
          />
          <NumberField
            label="Y"
            value={y}
            ariaLabel="Position Y"
            onCommit={(next) => {
              setY(next);
              commitTransform({ y: next });
            }}
          />
        </div>
        <div className="edinsp__presets" role="group" aria-label="Position presets">
          {VIDEO_PRESETS.map((preset) => {
            const px = Math.round(preset.x * frame.width);
            const py = Math.round(preset.y * frame.height);
            const active = x === px && y === py;
            return (
              <GridButton
                key={preset.id}
                active={active}
                ariaLabel={`${preset.label} (${px}, ${py})`}
                onClick={() => {
                  setX(px);
                  setY(py);
                  commitTransform({ x: px, y: py });
                }}
              >
                {preset.label}
              </GridButton>
            );
          })}
        </div>
        <ControlRow label="Scale" value={`${scale}%`}>
          <Slider
            ariaLabel="Scale"
            value={scale}
            min={10}
            max={400}
            onChange={setScale}
            onCommit={(next) => commit({ transform: { x, y, scale: next / 100, rotation } })}
            hideValue
          />
        </ControlRow>
        <ControlRow label="Rotation" value={`${rotation}°`}>
          <Slider
            ariaLabel="Rotation in degrees"
            value={rotation}
            min={-180}
            max={180}
            onChange={setRotation}
            onCommit={(next) => commit({ transform: { x, y, scale: scale / 100, rotation: next } })}
            hideValue
          />
        </ControlRow>
        <ControlRow label="Opacity" value={`${opacity}%`}>
          <Slider
            ariaLabel="Opacity"
            value={opacity}
            min={0}
            max={100}
            onChange={setOpacity}
            onCommit={(next) => commit({ opacity: next / 100 })}
            hideValue
          />
        </ControlRow>
        <Button
          variant="ghost"
          size="sm"
          iconLeft={<IconRefresh size={13} />}
          onClick={() => commit({ transform: { x: 0, y: 0, scale: 1, rotation: 0 } })}
        >
          Reset transform
        </Button>
      </InspectSection>

      <InspectSection id="video.blend" title="Blend" meta={blend === 'normal' ? 'off' : blend}>
        <Field label="Blend mode" hint="How this clip composites over the layers beneath it.">
          <SelectInput
            value={blend}
            aria-label="Blend mode"
            onChange={(event) => setClipBlend(clip.id, event.target.value as BlendMode)}
          >
            {BLEND_MODES.map((mode) => (
              <option key={mode.id} value={mode.id}>
                {mode.label}
              </option>
            ))}
          </SelectInput>
        </Field>
      </InspectSection>

      <InspectSection id="video.clip" title="Clip" meta={`${clip.kind} · ${formatDuration(clip.duration)}`} defaultOpen={false}>
        <div className="ifields">
          <NumberField
            label="Start (s)"
            value={clip.start}
            min={0}
            step={0.1}
            onCommit={(next) => commit({ start: next })}
          />
          <NumberField
            label="Duration (s)"
            value={clip.duration}
            min={0.05}
            step={0.1}
            onCommit={(next) => commit({ duration: next })}
          />
        </div>
        <div className="irow">
          <span className="irow__label">Track</span>
          <span className="irow__value t-mono">{clip.trackId}</span>
        </div>
        {clip.label ? (
          <div className="irow">
            <span className="irow__label">Label</span>
            <span className="irow__value t-mono">{clip.label}</span>
          </div>
        ) : null}
      </InspectSection>
    </>
  );
}

// ---------------------------------------------------------------------------
// Color
// ---------------------------------------------------------------------------

const SLIDER_MAX: Record<string, number> = {
  exposure: 1,
  contrast: 2,
  saturation: 2,
  vibrance: 2,
  temperature: 1,
  tint: 1,
  hue: 180,
  highlights: 1,
  shadows: 1,
  whites: 1,
  blacks: 1,
  vignette: 1,
  grain: 1,
  fade: 1,
  sharpen: 1,
};

const SLIDER_MIN: Record<string, number> = {
  exposure: -1,
  contrast: 0.25,
  saturation: 0,
  vibrance: 0,
  temperature: -1,
  tint: -1,
  hue: -180,
  highlights: -1,
  shadows: -1,
  whites: -1,
  blacks: -1,
  vignette: 0,
  grain: 0,
  fade: 0,
  sharpen: 0,
};

function gradeSliderText(key: string, value: number): string {
  switch (key) {
    case 'exposure':
    case 'highlights':
    case 'shadows':
    case 'whites':
    case 'blacks':
    case 'temperature':
    case 'tint':
      return `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
    case 'hue':
      return `${Math.round(value)}°`;
    case 'vignette':
    case 'grain':
    case 'fade':
    case 'sharpen':
      return `${Math.round(value * 100)}%`;
    default:
      return value.toFixed(2);
  }
}

function GradeSlider({
  entry,
  value,
  onChange,
  onCommit,
}: {
  entry: { key: string; label: string; note: string };
  value: number;
  onChange: (value: number) => void;
  onCommit: (value: number) => void;
}) {
  return (
    <ControlRow label={`${entry.label} — ${entry.note}`} value={gradeSliderText(entry.key, value)}>
      <Slider
        ariaLabel={entry.label}
        value={value}
        min={SLIDER_MIN[entry.key]}
        max={SLIDER_MAX[entry.key]}
        step={entry.key === 'hue' ? 1 : 0.01}
        format={(next) => gradeSliderText(entry.key, next)}
        onChange={onChange}
        onCommit={onCommit}
        hideValue
      />
    </ControlRow>
  );
}

function ColorPanel({
  clip,
  commitGrade,
}: {
  clip: Clip;
  commitGrade: (patch: Partial<Grade> | null) => void;
}) {
  const project = useEditorStore((s) => s.project);
  const storedClip = useEditorStore((s) => s.project.clips.find((item) => item.id === clip.id));
  const liveClip = storedClip ?? clip;
  const grade = resolveGrade(liveClip.grade);
  const legacyColor = liveClip.color;
  const looks = useMemo(loadLooks, []);

  const [draft, setDraft] = useState<Grade>(grade);
  const folded = useRef<string | null>(null);

  // Seed the controls from the clip; a clip that only has the legacy
  // `clip.color` triple is folded into the grade once, so the old Brightness /
  // Contrast / Saturation values keep working through one set of controls.
  useEffect(() => {
    if (storedClip?.grade === undefined && legacyColor && folded.current !== clip.id) {
      folded.current = clip.id;
      const exposure = roundTo(legacyColor.brightness - 1, 4);
      commitGrade({ exposure, contrast: legacyColor.contrast, saturation: legacyColor.saturation });
      return;
    }
    setDraft(resolveGrade(storedClip?.grade));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follow the stored grade, not every render
  }, [clip.id, storedClip?.grade, legacyColor]);

  const commitKey = (key: keyof typeof GRADE_LIMITS, value: number) => {
    if (draft[key] === value) return;
    setDraft((current) => ({ ...current, [key]: value }));
    commitGrade({ [key]: value } as Partial<Grade>);
  };

  // Wheels keep their own draft while a gesture is in flight so the readout
  // tracks the pointer, and land exactly one store write per gesture.
  const [wheels, setWheels] = useState(() => ({
    lift: grade.lift,
    gamma: grade.gamma,
    gain: grade.gain,
  }));
  useEffect(() => {
    setWheels({ lift: grade.lift, gamma: grade.gamma, gain: grade.gain });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follow the stored triples
  }, [grade.lift, grade.gamma, grade.gain]);

  const activeLook = grade.look ?? null;

  return (
    <>
      <InspectSection id="color.basic" title="Basic grade" meta="neutral 1.00">
        {GRADE_SLIDERS.map((entry) => (
          <GradeSlider
            key={entry.key}
            entry={entry}
            value={draft[entry.key]}
            onChange={(value) => setDraft((current) => ({ ...current, [entry.key]: value }))}
            onCommit={(value) => commitKey(entry.key, value)}
          />
        ))}
        <p className="isection__note t-mono">
          temperature {formatUnits(draft.temperature, 2)} · tint {formatUnits(draft.tint, 2)} · hue{' '}
          {Math.round(draft.hue)}°
        </p>
      </InspectSection>

      <InspectSection id="color.wheels" title="3-way wheels" meta="lift / gamma / gain">
        <div className="edinsp__wheels">
          {WHEELS.map((wheel) => (
            <ColorWheel
              key={wheel.key}
              label={wheel.label}
              note={wheel.note}
              triple={wheels[wheel.key]}
              onChange={(triple) =>
                setWheels((current) => ({ ...current, [wheel.key]: triple }))
              }
              onCommit={(triple) => commitGrade({ [wheel.key]: triple } as Partial<Grade>)}
            />
          ))}
        </div>
        <p className="isection__note t-mono">
          Drag to push a hue, further from the centre is stronger. Arrow keys nudge, double-click resets to neutral.
        </p>
      </InspectSection>

      <InspectSection id="color.film" title="Film" meta="0 – 100%">
        {FILM_SLIDERS.map((entry) => (
          <GradeSlider
            key={entry.key}
            entry={entry}
            value={draft[entry.key]}
            onChange={(value) => setDraft((current) => ({ ...current, [entry.key]: value }))}
            onCommit={(value) => commitKey(entry.key, value)}
          />
        ))}
      </InspectSection>

      <InspectSection id="color.looks" title="Looks" meta={activeLook ?? 'none'}>
        <div className="edinsp__chips" role="group" aria-label="Colour looks">
          <GridButton active={!activeLook} onClick={() => commitGrade(null)}>
            None
          </GridButton>
          {looks.map((look) => (
            <GridButton
              key={look.id}
              active={activeLook === look.id}
              onClick={() => commitGrade(gradeForLook(grade, look))}
            >
              {look.name}
            </GridButton>
          ))}
        </div>
        <p className="isection__note">
          A look writes a grade onto the clip: {looks.length} looks from the library. Move a slider afterwards and the
          manual value wins for that field.
        </p>
        <Button
          variant="secondary"
          size="sm"
          block
          iconLeft={<IconRefresh size={13} />}
          onClick={() => commitGrade(null)}
        >
          Reset all
        </Button>
      </InspectSection>

      <p className="isection__note t-mono edinsp__hint">
        {project.settings.width}×{project.settings.height} · {project.settings.fps} fps
      </p>
    </>
  );
}

/**
 * One 3-way wheel. The disc is painted on a canvas (hue by angle, saturation by
 * radius, luma by the vertical axis) and the marker follows the stored triple.
 */
function ColorWheel({
  label,
  note,
  triple,
  onChange,
  onCommit,
}: {
  label: string;
  note: string;
  triple: RgbTriple;
  onChange: (triple: RgbTriple) => void;
  onCommit: (triple: RgbTriple) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pos, setPos] = useState(() => tripleToWheel(triple));
  const dragging = useRef(false);
  const wheelId = useId();

  useEffect(() => {
    if (dragging.current) return;
    setPos(tripleToWheel(triple));
  }, [triple.r, triple.g, triple.b]); // eslint-disable-line react-hooks/exhaustive-deps -- follow the store

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = 96;
    const ctx = prepareCanvas(canvas, size, size);
    if (!ctx) return;
    const radius = size / 2 - 4;
    const cx = size / 2;
    const cy = size / 2;
    const ink = cssToken('--surface-1', '#0b0b0c');
    const paper = cssToken('--fg', '#f2f0ea');
    ctx.clearRect(0, 0, size, size);
    // Ring: the usable rim. Colour lives inside it.
    ctx.fillStyle = cssToken('--surface-2', 'rgba(242, 240, 234, 0.04)');
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = cssToken('--line', 'rgba(242, 240, 234, 0.16)');
    ctx.lineWidth = 1;
    ctx.stroke();
    // Hue/saturation disc, painted per pixel so the neutral centre is真实 grey.
    const step = 2;
    for (let py = 0; py < size; py += step) {
      for (let px = 0; px < size; px += step) {
        const dx = (px + step / 2 - cx) / radius;
        const dy = (py + step / 2 - cy) / radius;
        const distance = Math.hypot(dx, dy);
        if (distance > 1) continue;
        const angle = Math.atan2(dy, dx);
        const hue = (angle * 180) / Math.PI;
        const saturation = Math.min(1, distance * 1.15);
        const luma = 0.5 + 0.16 * (1 - distance);
        ctx.fillStyle = `hsl(${hue.toFixed(1)} ${(saturation * 92).toFixed(1)}% ${(luma * 100).toFixed(1)}%)`;
        ctx.fillRect(px, py, step, step);
      }
    }
    // Crosshair for the neutral centre (equal R, G and B).
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(cx - radius, cy);
    ctx.lineTo(cx + radius, cy);
    ctx.moveTo(cx, cy - radius);
    ctx.lineTo(cx, cy + radius);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // Marker.
    const mx = cx + (pos.cx - 0.5) * 2 * radius;
    const my = cy + (pos.cy - 0.5) * 2 * radius;
    ctx.beginPath();
    ctx.arc(mx, my, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.globalAlpha = 0.85;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = paper;
    ctx.stroke();
  }, [pos.cx, pos.cy]);

  const applyFromPointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const cx = (event.clientX - rect.left) / rect.width;
    const cy = (event.clientY - rect.top) / rect.height;
    const dx = cx - 0.5;
    const dy = cy - 0.5;
    const distance = Math.hypot(dx, dy);
    const limit = 0.5;
    const clamped = distance > limit ? limit / distance : 1;
    const next = { cx: 0.5 + dx * clamped, cy: 0.5 + dy * clamped };
    setPos(next);
    return next;
  };

  const angleOf = (position: { cx: number; cy: number }) => {
    const degrees = (Math.atan2(position.cy - 0.5, position.cx - 0.5) * 180) / Math.PI;
    return (degrees + 360) % 360;
  };
  const distanceOf = (position: { cx: number; cy: number }) =>
    Math.min(Math.hypot(position.cx - 0.5, position.cy - 0.5), 0.5);

  const atAngle = (degrees: number, distance = Math.max(distanceOf(pos), 0.12)) => {
    const radians = (degrees * Math.PI) / 180;
    return {
      cx: 0.5 + Math.cos(radians) * distance,
      cy: 0.5 + Math.sin(radians) * distance,
    };
  };

  const nudge = (degrees: number, distanceDelta: number) => {
    const next = atAngle(angleOf(pos) + degrees, Math.min(0.5, Math.max(0, distanceOf(pos) + distanceDelta)));
    const value = setAndPush(next);
    onCommit(value);
  };

  const reset = () => {
    setPos({ cx: 0.5, cy: 0.5 });
    onChange({ r: 1, g: 1, b: 1 });
    onCommit({ r: 1, g: 1, b: 1 });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLCanvasElement>) => {
    const step = event.shiftKey ? 15 : 5;
    switch (event.key) {
      case 'ArrowLeft':
        event.preventDefault();
        nudge(-step, 0);
        break;
      case 'ArrowRight':
        event.preventDefault();
        nudge(step, 0);
        break;
      case 'ArrowUp':
        event.preventDefault();
        nudge(0, 0.04);
        break;
      case 'ArrowDown':
        event.preventDefault();
        nudge(0, -0.04);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        reset();
        break;
      default:
        break;
    }
  };

  const setAndPush = (next: { cx: number; cy: number }) => {
    setPos(next);
    const value = wheelToTriple(next);
    onChange(value);
    return value;
  };

  const hue = Math.round(angleOf(pos));
  const strength = Math.round((distanceOf(pos) / 0.5) * 100);
  const readout = `${formatTriple(triple)} · hue ${hue}° · strength ${strength}%`;

  return (
    <div className="edinsp__wheel">
      <div className="edinsp__wheel-head">
        <span className="edinsp__wheel-label">{label}</span>
        <span className="edinsp__wheel-note t-mono">{note}</span>
      </div>
      <canvas
        ref={canvasRef}
        className="edinsp__wheel-canvas"
        width={96}
        height={96}
        tabIndex={0}
        role="slider"
        aria-label={`${label} colour wheel: ${note}`}
        aria-valuemin={0}
        aria-valuemax={360}
        aria-valuenow={hue}
        aria-valuetext={readout}
        onPointerDown={(event) => {
          dragging.current = true;
          event.currentTarget.setPointerCapture(event.pointerId);
          setAndPush(applyFromPointer(event));
        }}
        onPointerMove={(event) => {
          if (!dragging.current) return;
          setAndPush(applyFromPointer(event));
        }}
        onPointerUp={(event) => {
          if (!dragging.current) return;
          dragging.current = false;
          const next = applyFromPointer(event);
          setPos(next);
          onCommit(wheelToTriple(next));
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
        onDoubleClick={reset}
        onKeyDown={onKeyDown}
      />
      {/* The visible slider is the wheel's second accessible handle: it rotates
          the hue while the wheel itself also accepts drag and arrow keys. */}
      <input
        id={`edinsp-wheel-${wheelId}`}
        className="edinsp__wheel-slider"
        type="range"
        min={0}
        max={359}
        step={1}
        value={hue}
        aria-label={`${label} wheel hue`}
        aria-valuenow={hue}
        aria-valuetext={`${hue} degrees, strength ${strength} percent`}
        onChange={(event) => {
          const next = atAngle(Number(event.target.value));
          const value = setAndPush(next);
          onCommit(value);
        }}
      />
      <span className="edinsp__wheel-readout t-mono">
        {formatTriple(triple)}
        <br />
        {strength}% strength
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Speed
// ---------------------------------------------------------------------------

const SPEED_PRESETS = [0.5, 1, 1.5, 2, 4];

function SpeedPanel({
  clip,
  commit,
  setClipSpeedRamp,
}: {
  clip: Clip;
  commit: (props: Partial<Clip>) => boolean;
  setClipSpeedRamp: (clipId: string, points: SpeedPoint[] | null) => boolean;
}) {
  const live = useEditorStore((s) => s.project.clips.find((item) => item.id === clip.id)) ?? clip;
  const [speed, setSpeed] = useState(() => live.speed);
  const [ramp, setRamp] = useState<SpeedPoint[]>(() => live.speedRamp?.points ?? []);

  useEffect(() => {
    setSpeed(clip.speed);
    setRamp(clip.speedRamp?.points ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on a new selection only
  }, [clip.id]);

  useEffect(() => {
    setRamp(clip.speedRamp?.points ?? []);
  }, [clip.speedRamp]);

  const hasRamp = ramp.length >= 2;
  const timelineSpan = live.duration;
  const sourceSpan = (() => {
    if (!hasRamp) return timelineSpan * live.speed;
    const table = buildSpeedRampTable({ points: ramp });
    return integrateRate(table, 0, timelineSpan, 64);
  })();

  const commitRamp = (points: SpeedPoint[]) => {
    const clean = normaliseRampPoints(points, live.duration);
    setRamp(clean);
    if (clean.length >= 2) setClipSpeedRamp(clip.id, clean);
  };

  return (
    <>
      <InspectSection id="speed.rate" title="Playback rate" meta={formatUnits(speed, 2, 'x')}>
        <ControlRow label="Speed" value={formatUnits(speed, 2, 'x')}>
          <Slider
            ariaLabel="Playback speed"
            value={speed}
            min={0.25}
            max={4}
            step={0.05}
            format={(value) => formatUnits(value, 2, 'x')}
            onChange={setSpeed}
            onCommit={(value) => commit({ speed: value })}
            hideValue
          />
        </ControlRow>
        <div className="edinsp__chips" role="group" aria-label="Speed presets">
          {SPEED_PRESETS.map((preset) => (
            <GridButton
              key={preset}
              active={Math.abs(speed - preset) < 0.001}
              onClick={() => {
                setSpeed(preset);
                commit({ speed: preset });
              }}
            >
              {preset}x
            </GridButton>
          ))}
        </div>
        <div className="edinsp__readouts">
          <div className="edinspect__prop-item">
            <span className="t-meta">Timeline length</span>
            <span className="t-mono">{formatDuration(timelineSpan)}</span>
          </div>
          <div className="edinspect__prop-item">
            <span className="t-meta">Source used</span>
            <span className="t-mono">{formatDuration(Math.max(0, sourceSpan))}</span>
          </div>
        </div>
        <p className="isection__note t-mono">
          {hasRamp
            ? 'a ramp is active — it overrides the flat rate'
            : `in ${formatUnits(live.in, 2)}s · out ${formatUnits(live.in + sourceSpan, 2)}s`}
        </p>
      </InspectSection>

      <InspectSection id="speed.ramp" title="Speed ramp" meta={hasRamp ? `${ramp.length} points` : 'off'}>
        <RampCurve points={ramp} duration={live.duration} />
        <div className="edinsp__chips" role="group" aria-label="Ramp presets">
          {RAMP_PRESETS.map((preset) => (
            <GridButton
              key={preset.id}
              ariaLabel={`${preset.label}: ${preset.note}`}
              onClick={() => commitRamp(preset.points(live.duration))}
            >
              {preset.label}
            </GridButton>
          ))}
        </div>
        <div className="edinsp__ramp-actions">
          <Button
            variant="secondary"
            size="sm"
            iconLeft={<IconPlus size={13} />}
            onClick={() => commitRamp(insertRampPoint(ramp, live.duration))}
          >
            {hasRamp ? 'Add point' : 'Add ramp'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!hasRamp}
            onClick={() => {
              setRamp([]);
              setClipSpeedRamp(clip.id, null);
            }}
          >
            Clear ramp
          </Button>
        </div>

        {hasRamp ? (
          <ul className="edinsp__ramp-list">
            {ramp.map((point, index) => (
              <li className="edinsp__ramp-row" key={`${point.t}-${index}`}>
                <span className="edinsp__ramp-index t-mono">{index + 1}</span>
                <NumberField
                  label="Time"
                  value={point.t}
                  min={0}
                  max={live.duration}
                  step={0.05}
                  ariaLabel={`Ramp point ${index + 1} time in seconds`}
                  onCommit={(next) => commitRamp(updateRampPoint(ramp, live.duration, index, { t: next }))}
                />
                <NumberField
                  label="Rate"
                  value={point.v}
                  min={0.1}
                  max={10}
                  step={0.05}
                  ariaLabel={`Ramp point ${index + 1} rate`}
                  onCommit={(next) => commitRamp(updateRampPoint(ramp, live.duration, index, { v: next }))}
                />
                <label className="edinsp__mini">
                  <span className="edinsp__mini-label">Ease</span>
                  <SelectInput
                    value={point.ease ?? 'linear'}
                    aria-label={`Ramp point ${index + 1} ease`}
                    onChange={(event) =>
                      commitRamp(updateRampPoint(ramp, live.duration, index, { ease: event.target.value as EaseName }))
                    }
                  >
                    {EASE_OPTIONS.map((ease) => (
                      <option key={ease.id} value={ease.id}>
                        {ease.label}
                      </option>
                    ))}
                  </SelectInput>
                </label>
                <IconButton
                  label={`Remove ramp point ${index + 1}`}
                  size="sm"
                  icon={<IconTrash size={13} />}
                  disabled={ramp.length <= 2}
                  onClick={() => commitRamp(removeRampPoint(ramp, index))}
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="isection__note">
            No ramp yet. Add one to change the rate across the clip; the flat playback rate above stays as the
            fallback.
          </p>
        )}
      </InspectSection>
    </>
  );
}

function RampCurve({ points, duration }: { points: SpeedPoint[]; duration: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const width = 240;
  const height = 86;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = cssToken('--surface-2', 'rgba(242, 240, 234, 0.03)');
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = cssToken('--line-faint', 'rgba(242, 240, 234, 0.08)');
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i += 1) {
      const y = (height / 4) * i + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    const span = duration > 0 ? duration : 1;
    const maxRate = 4;
    const toXY = (t: number, v: number) => ({
      x: (Math.min(t, span) / span) * width,
      y: height - (Math.min(v, maxRate) / maxRate) * height,
    });
    // 1x reference line.
    const one = toXY(0, 1);
    ctx.strokeStyle = cssToken('--line', 'rgba(242, 240, 234, 0.18)');
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, one.y);
    ctx.lineTo(width, one.y);
    ctx.stroke();
    ctx.setLineDash([]);

    if (points.length === 0) {
      ctx.fillStyle = cssToken('--fg-faint', '#56554f');
      ctx.font = '10px monospace';
      ctx.fillText('flat 1.00x', 8, height - 10);
      return;
    }

    const table = buildSpeedRampTable({ points });
    const samples = 96;
    ctx.strokeStyle = cssToken('--accent', '#e07a4f');
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i <= samples; i += 1) {
      const t = (i / samples) * span;
      const rate = i === 0
        ? points[0].v
        : Math.max(0, (integrateRate(table, 0, t, 48) - integrateRate(table, 0, Math.max(0, t - span / samples), 24)) / (span / samples));
      const { x, y } = toXY(t, rate);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    for (const point of points) {
      const { x, y } = toXY(point.t, point.v);
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = cssToken('--surface-1', '#0b0b0c');
      ctx.fill();
      ctx.strokeStyle = cssToken('--fg', '#f2f0ea');
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.fillStyle = cssToken('--fg-muted', '#7d7c76');
    ctx.font = '9px monospace';
    ctx.fillText('4x', 3, 10);
    ctx.fillText('1x', 3, one.y - 3);
  }, [points, duration]);

  return (
    <canvas
      ref={ref}
      className="edinsp__curve"
      width={width}
      height={height}
      role="img"
      aria-label={points.length > 0 ? `Speed ramp with ${points.length} points` : 'No speed ramp'}
    />
  );
}

// ---------------------------------------------------------------------------
// Animation
// ---------------------------------------------------------------------------

type KeyMap = Partial<Record<AnimatableProp, Keyframe[]>>;

function AnimationPanel({
  clip,
  playhead,
  fps,
  localTime,
  commit,
  onSeek,
}: {
  clip: Clip;
  playhead: number;
  fps: number;
  localTime: number;
  commit: (props: Partial<Clip>) => boolean;
  onSeek: (time: number) => void;
}) {
  const live = useEditorStore((s) => s.project.clips.find((item) => item.id === clip.id)) ?? clip;
  const keys: KeyMap = live.keyframes ?? {};
  // Only properties a render path samples get offered (see RENDERED_PROPS).
  const usedProps = ANIMATABLE_PROPS.filter(
    (entry) => isRenderedProp(entry.id) && (keys[entry.id]?.length ?? 0) > 0,
  );
  const available = ANIMATABLE_PROPS.filter(
    (entry) => isRenderedProp(entry.id) && (keys[entry.id]?.length ?? 0) === 0,
  );

  const [addProp, setAddProp] = useState<AnimatableProp>(() => available[0]?.id ?? 'opacity');
  const [activeProp, setActiveProp] = useState<AnimatableProp | null>(usedProps[0]?.id ?? null);

  useEffect(() => {
    if (!activeProp || (keys[activeProp]?.length ?? 0) === 0) {
      setActiveProp(usedProps[0]?.id ?? null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keep the row valid
  }, [clip.id, usedProps.map((entry) => entry.id).join(',')]);

  // Keep the "add property" picker on a property that is still unkeyed.
  useEffect(() => {
    if (available.length > 0 && !available.some((entry) => entry.id === addProp)) {
      setAddProp(available[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only re-point when the list changes
  }, [available.map((entry) => entry.id).join(',')]);

  const writeKeys = (next: KeyMap): boolean => {
    const cleaned: KeyMap = {};
    for (const [prop, list] of Object.entries(next) as Array<[AnimatableProp, Keyframe[]]>) {
      if (list && list.length > 0) cleaned[prop] = list;
    }
    return commit({ keyframes: Object.keys(cleaned).length > 0 ? cleaned : undefined });
  };

  const addKeyAtPlayhead = (prop: AnimatableProp) => {
    const time = localTimeFor(live, playhead, fps);
    // Key what the property actually shows at the playhead: a sampled value on
    // an animated track, the static value otherwise.
    const value = sampleKeyframes(keys[prop], time) ?? defaultAnimValue(live, prop);
    const list = upsertKeyframe(keys[prop], time, value, 'linear');
    if (writeKeys({ ...keys, [prop]: list })) setActiveProp(prop);
  };

  const removeKeyAtPlayhead = (prop: AnimatableProp) => {
    const time = localTimeFor(live, playhead, fps);
    const tolerance = Math.max(1 / Math.max(1, fps) / 2, 1e-4);
    const list = (keys[prop] ?? []).filter((key) => Math.abs(key.t - time) > tolerance);
    writeKeys({ ...keys, [prop]: list });
  };

  const activeKeys = activeProp ? keys[activeProp] ?? [] : [];
  const keyAtPlayhead = activeKeys.some(
    (key) => Math.abs(key.t - localTime) <= Math.max(1 / Math.max(1, fps) / 2, 1e-4),
  );

  return (
    <>
      <InspectSection id="anim.props" title="Animated properties" meta={`${usedProps.length} tracks`}>
        {usedProps.length > 0 ? (
          <ul className="edinsp__keylist">
            {usedProps.map((entry) => (
              <li key={entry.id}>
                <button
                  type="button"
                  className={`edinsp__keyprop ${activeProp === entry.id ? 'is-active' : ''}`.trim()}
                  onClick={() => setActiveProp(entry.id)}
                >
                  <IconKeyframe size={11} />
                  <span className="edinsp__keyprop-name">{entry.label}</span>
                  <span className="edinsp__keyprop-count t-mono">{(keys[entry.id] ?? []).length} keys</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="isection__note">No keyframes on this clip yet. Add a property below, then key it at the playhead.</p>
        )}
        <Field label="Add property">
          <div className="edinsp__inline">
            <SelectInput
              value={addProp}
              aria-label="Property to animate"
              onChange={(event) => setAddProp(event.target.value as AnimatableProp)}
            >
              {available.length > 0 ? (
                available.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.label}
                  </option>
                ))
              ) : (
                <option value={addProp}>Every property is keyed</option>
              )}
            </SelectInput>
            <Button
              variant="secondary"
              size="sm"
              disabled={available.length === 0}
              onClick={() => addKeyAtPlayhead(addProp)}
            >
              Add key
            </Button>
          </div>
        </Field>
      </InspectSection>

      {activeProp ? (
        <InspectSection id="anim.keys" title="Keyframes" meta={`${activeProp} · ${activeKeys.length}`}>
          <KeyCurve keysByProp={keys} duration={live.duration} localTime={localTime} />
          <div className="edinsp__key-actions">
            <Button
              variant="secondary"
              size="sm"
              disabled={keyAtPlayhead}
              onClick={() => addKeyAtPlayhead(activeProp)}
            >
              Add key at playhead
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={!keyAtPlayhead}
              onClick={() => removeKeyAtPlayhead(activeProp)}
            >
              Remove key
            </Button>
          </div>
          <p className="isection__note t-mono">
            clip {formatDuration(live.start)} – {formatDuration(live.start + live.duration)} · keys{' '}
            {activeKeys.length}
          </p>
          <ul className="edinsp__keyrows">
            {activeKeys.map((key, index) => (
              <li className="edinsp__keyrow" key={`${key.t}-${index}`}>
                <button
                  type="button"
                  className="edinsp__keyjump t-mono"
                  aria-label={`Move the playhead to keyframe ${index + 1}`}
                  onClick={() => onSeek(live.start + key.t)}
                >
                  {formatUnits(key.t, 2, 's')}
                </button>
                <NumberField
                  label="Time"
                  value={key.t}
                  min={0}
                  step={0.05}
                  ariaLabel={`Keyframe ${index + 1} time`}
                  onCommit={(next) => writeKeys({ ...keys, [activeProp]: replaceKeyframe(activeKeys, index, { t: Math.min(next, live.duration) }) })}
                />
                <NumberField
                  label="Value"
                  value={key.v}
                  step={0.01}
                  ariaLabel={`Keyframe ${index + 1} value`}
                  onCommit={(next) => writeKeys({ ...keys, [activeProp]: replaceKeyframe(activeKeys, index, { v: next }) })}
                />
                <Field label="Ease">
                  <SelectInput
                    value={key.ease ?? 'linear'}
                    aria-label={`Keyframe ${index + 1} ease`}
                    onChange={(event) =>
                      writeKeys({
                        ...keys,
                        [activeProp]: replaceKeyframe(activeKeys, index, { ease: event.target.value as EaseName }),
                      })
                    }
                  >
                    {EASE_OPTIONS.map((ease) => (
                      <option key={ease.id} value={ease.id}>
                        {ease.label}
                      </option>
                    ))}
                  </SelectInput>
                </Field>
                <IconButton
                  label={`Remove keyframe ${index + 1}`}
                  size="sm"
                  icon={<IconTrash size={13} />}
                  onClick={() =>
                    writeKeys({
                      ...keys,
                      [activeProp]: activeKeys.filter((_, position) => position !== index),
                    })
                  }
                />
              </li>
            ))}
          </ul>
        </InspectSection>
      ) : null}
    </>
  );
}

function KeyCurve({ keysByProp, duration, localTime }: { keysByProp: KeyMap; duration: number; localTime: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const width = 240;
  const height = 96;
  // A stable key so the canvas repaints when the tracks change, not on every
  // parent render (the parent builds a new object each time).
  const signature = JSON.stringify(keysByProp);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = prepareCanvas(canvas, width, height);
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = cssToken('--surface-2', 'rgba(242, 240, 234, 0.03)');
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = cssToken('--line-faint', 'rgba(242, 240, 234, 0.08)');
    ctx.lineWidth = 1;
    for (let i = 1; i < 4; i += 1) {
      const y = (height / 4) * i + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
    const span = duration > 0 ? duration : 1;
    const tracks = Object.entries(keysByProp).filter(([, list]) => (list ?? []).length > 0) as Array<
      [AnimatableProp, Keyframe[]]
    >;
    if (tracks.length === 0) {
      ctx.fillStyle = cssToken('--fg-faint', '#56554f');
      ctx.font = '10px monospace';
      ctx.fillText('no keys', 8, height - 10);
      return;
    }
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const [, list] of tracks) {
      for (const key of list) {
        min = Math.min(min, key.v);
        max = Math.max(max, key.v);
      }
    }
    if (!Number.isFinite(min) || !Number.isFinite(max)) return;
    if (max - min < 1e-4) {
      min -= 1;
      max += 1;
    }
    const pad = (max - min) * 0.12;
    min -= pad;
    max += pad;
    const toY = (value: number) => height - ((value - min) / (max - min)) * height;

    for (const [prop, list] of tracks) {
      const sorted = [...list].sort((a, b) => a.t - b.t);
      const accent = prop === tracks[0][0];
      ctx.strokeStyle = accent ? cssToken('--accent', '#e07a4f') : cssToken('--line-strong', 'rgba(242, 240, 234, 0.3)');
      ctx.lineWidth = accent ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(0, toY(sorted[0].v));
      for (let index = 0; index < sorted.length - 1; index += 1) {
        const left = sorted[index];
        const right = sorted[index + 1];
        const hold = (left.ease ?? 'linear') === 'hold';
        const x0 = (left.t / span) * width;
        const x1 = (right.t / span) * width;
        if (hold) {
          ctx.lineTo(x1, toY(left.v));
          ctx.lineTo(x1, toY(right.v));
        } else {
          ctx.lineTo(x1, toY(right.v));
        }
        if (x0 < 0) ctx.moveTo(0, toY(left.v));
      }
      ctx.lineTo(width, toY(sorted[sorted.length - 1].v));
      ctx.stroke();
      for (const key of sorted) {
        ctx.beginPath();
        ctx.arc((key.t / span) * width, toY(key.v), 2.6, 0, Math.PI * 2);
        ctx.fillStyle = cssToken('--surface-1', '#0b0b0c');
        ctx.fill();
        ctx.strokeStyle = cssToken('--fg', '#f2f0ea');
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }

    // Playhead.
    const px = (Math.min(localTime, span) / span) * width;
    ctx.strokeStyle = cssToken('--fg', '#f2f0ea');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
    ctx.stroke();

    ctx.fillStyle = cssToken('--fg-muted', '#7d7c76');
    ctx.font = '9px monospace';
    ctx.fillText(formatUnits(max, 1), 3, 10);
    ctx.fillText(formatUnits(min, 1), 3, height - 3);
  }, [signature, duration, localTime]); // eslint-disable-line react-hooks/exhaustive-deps -- signature covers the tracks

  return (
    <canvas
      ref={ref}
      className="edinsp__curve"
      width={width}
      height={height}
      role="img"
      aria-label="Keyframe curve preview"
    />
  );
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

function AudioPanel({
  clip,
  commit,
  track,
  updateTrackAudio,
  onTrackMute,
}: {
  clip: Clip;
  commit: (props: Partial<Clip>) => boolean;
  track: { id: string; name: string; kind: string; muted: boolean; audio?: Partial<TrackAudio> } | undefined;
  updateTrackAudio: (trackId: string, patch: Partial<TrackAudio>) => boolean;
  onTrackMute: (trackId: string, muted: boolean) => void;
}) {
  const live = useEditorStore((s) => s.project.clips.find((item) => item.id === clip.id)) ?? clip;
  const [volume, setVolume] = useState(() => Math.round(live.volume * 100));
  const [fadeIn, setFadeIn] = useState(() => live.fadeIn);
  const [fadeOut, setFadeOut] = useState(() => live.fadeOut);

  useEffect(() => {
    setVolume(Math.round(clip.volume * 100));
    setFadeIn(clip.fadeIn);
    setFadeOut(clip.fadeOut);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload on a new selection only
  }, [clip.id]);

  const audio: TrackAudio = resolveTrackAudio(track?.audio);
  const hasAudioTrack = track?.kind === 'audio';

  // Every mixer slider writes state on drag and lands a single undo step on
  // release, so a whole gesture is one step in the history.
  const patch = useMemo(
    () => (next: Partial<TrackAudio>) => {
      if (track) updateTrackAudio(track.id, next);
    },
    [track, updateTrackAudio],
  );

  if (!hasAudioTrack) {
    return (
      <>
        <InspectSection id="audio.clip" title="Clip audio">
          <ClipAudioControls
            clip={live}
            volume={volume}
            setVolume={setVolume}
            fadeIn={fadeIn}
            setFadeIn={setFadeIn}
            fadeOut={fadeOut}
            setFadeOut={setFadeOut}
            commit={commit}
          />
        </InspectSection>
        <EmptyState
          variant="inline"
          kicker="Track mixer"
          title="No track mixer"
          body={`"${track?.name ?? 'This track'}" does not carry audio. Move the clip to an audio track to mix it.`}
        />
      </>
    );
  }

  return (
    <>
      <InspectSection id="audio.clip" title="Clip audio" meta={`${volume}%`}>
        <ClipAudioControls
          clip={live}
          volume={volume}
          setVolume={setVolume}
          fadeIn={fadeIn}
          setFadeIn={setFadeIn}
          fadeOut={fadeOut}
          setFadeOut={setFadeOut}
          commit={commit}
        />
      </InspectSection>

      <InspectSection id="audio.mixer" title="Track mixer" meta={track?.name ?? 'audio'}>
        <ControlRow label="Volume" value={`${Math.round(audio.volume * 100)}%`}>
          <Slider
            ariaLabel="Track volume"
            value={Math.round(audio.volume * 100)}
            min={0}
            max={200}
            onChange={(value) => patch({ volume: value / 100 })}
            onCommit={(value) => patch({ volume: value / 100 })}
            format={(value) => `${value}%`}
            hideValue
          />
        </ControlRow>
        <ControlRow label="Pan" value={panText(audio.pan)}>
          <Slider
            ariaLabel="Track pan"
            value={Math.round(audio.pan * 100)}
            min={-100}
            max={100}
            onChange={(value) => patch({ pan: value / 100 })}
            onCommit={(value) => patch({ pan: value / 100 })}
            format={(value) => panText(value / 100)}
            hideValue
          />
        </ControlRow>
        <Toggle
          checked={track?.muted ?? false}
          label="Mute track"
          description="Silences every clip on this track"
          onChange={(checked) => {
            if (track) onTrackMute(track.id, checked);
          }}
        />
        <Toggle
          checked={audio.duck}
          label="Duck under speech"
          description="Lowers this track when a voice clip plays"
          onChange={(checked) => patch({ duck: checked })}
        />
        {audio.duck ? (
          <>
            <ControlRow label="Duck amount" value={`${Math.round(audio.duckAmount * 100)}%`}>
              <Slider
                ariaLabel="Duck amount"
                value={Math.round(audio.duckAmount * 100)}
                min={0}
                max={100}
                onChange={(value) => patch({ duckAmount: value / 100 })}
                onCommit={(value) => patch({ duckAmount: value / 100 })}
                format={(value) => `${value}%`}
                hideValue
              />
            </ControlRow>
            <ControlRow label="Duck release" value={formatUnits(audio.duckRelease, 2, 's')}>
              <Slider
                ariaLabel="Duck release in seconds"
                value={audio.duckRelease}
                min={0}
                max={5}
                step={0.05}
                onChange={(value) => patch({ duckRelease: value })}
                onCommit={(value) => patch({ duckRelease: value })}
                format={(value) => formatUnits(value, 2, 's')}
                hideValue
              />
            </ControlRow>
          </>
        ) : null}
      </InspectSection>

      <InspectSection id="audio.eq" title="Equaliser" meta="3 band">
        <ControlRow label="Low" value={eqText(audio.eqLow)}>
          <Slider
            ariaLabel="Low band gain"
            value={Math.round(audio.eqLow * 100)}
            min={-100}
            max={100}
            onChange={(value) => patch({ eqLow: value / 100 })}
            onCommit={(value) => patch({ eqLow: value / 100 })}
            format={() => eqText(audio.eqLow)}
            hideValue
          />
        </ControlRow>
        <ControlRow label="Mid" value={eqText(audio.eqMid)}>
          <Slider
            ariaLabel="Mid band gain"
            value={Math.round(audio.eqMid * 100)}
            min={-100}
            max={100}
            onChange={(value) => patch({ eqMid: value / 100 })}
            onCommit={(value) => patch({ eqMid: value / 100 })}
            format={() => eqText(audio.eqMid)}
            hideValue
          />
        </ControlRow>
        <ControlRow label="High" value={eqText(audio.eqHigh)}>
          <Slider
            ariaLabel="High band gain"
            value={Math.round(audio.eqHigh * 100)}
            min={-100}
            max={100}
            onChange={(value) => patch({ eqHigh: value / 100 })}
            onCommit={(value) => patch({ eqHigh: value / 100 })}
            format={() => eqText(audio.eqHigh)}
            hideValue
          />
        </ControlRow>
        <ControlRow label="Denoise" value={`${Math.round(audio.denoise * 100)}%`}>
          <Slider
            ariaLabel="Denoise amount"
            value={Math.round(audio.denoise * 100)}
            min={0}
            max={100}
            onChange={(value) => patch({ denoise: value / 100 })}
            onCommit={(value) => patch({ denoise: value / 100 })}
            format={(value) => `${value}%`}
            hideValue
          />
        </ControlRow>
        <Button
          variant="ghost"
          size="sm"
          iconLeft={<IconRefresh size={13} />}
          onClick={() =>
            patch({
              volume: 1,
              pan: 0,
              duck: false,
              duckAmount: 0.7,
              duckRelease: 0.4,
              eqLow: 0,
              eqMid: 0,
              eqHigh: 0,
              denoise: 0,
            })
          }
        >
          Reset mixer
        </Button>
      </InspectSection>
    </>
  );
}

function ClipAudioControls({
  clip,
  volume,
  setVolume,
  fadeIn,
  setFadeIn,
  fadeOut,
  setFadeOut,
  commit,
}: {
  clip: Clip;
  volume: number;
  setVolume: (value: number) => void;
  fadeIn: number;
  setFadeIn: (value: number) => void;
  fadeOut: number;
  setFadeOut: (value: number) => void;
  commit: (props: Partial<Clip>) => boolean;
}) {
  return (
    <>
      <ControlRow label="Volume" value={`${volume}%`}>
        <Slider
          ariaLabel="Clip volume"
          value={volume}
          min={0}
          max={100}
          onChange={setVolume}
          onCommit={(value) => commit({ volume: value / 100 })}
          format={(value) => `${value}%`}
          hideValue
        />
      </ControlRow>
      <Toggle
        checked={clip.muted}
        label="Mute clip"
        description="Silences this clip only"
        onChange={(checked) => commit({ muted: checked })}
      />
      <div className="ifields">
        <NumberField
          label="Fade in (s)"
          value={fadeIn}
          min={0}
          max={clip.duration}
          step={0.1}
          onCommit={(next) => {
            setFadeIn(next);
            commit({ fadeIn: next });
          }}
        />
        <NumberField
          label="Fade out (s)"
          value={fadeOut}
          min={0}
          max={clip.duration}
          step={0.1}
          onCommit={(next) => {
            setFadeOut(next);
            commit({ fadeOut: next });
          }}
        />
      </div>
      <p className="isection__note t-mono">
        in {formatUnits(clip.fadeIn, 2, 's')} · out {formatUnits(clip.fadeOut, 2, 's')} ·{' '}
        {formatDuration(clip.duration)} clip
      </p>
    </>
  );
}

function panText(pan: number): string {
  if (Math.abs(pan) < 0.01) return 'centre';
  return `${pan < 0 ? 'L' : 'R'} ${Math.round(Math.abs(pan) * 100)}%`;
}

function eqText(value: number): string {
  const db = Math.round(value * 12);
  return `${db > 0 ? '+' : ''}${db} dB`;
}

// ---------------------------------------------------------------------------
// Mask & Key
// ---------------------------------------------------------------------------

function MaskPanel({
  clip,
  setClipMask,
  setClipChroma,
}: {
  clip: Clip;
  setClipMask: (clipId: string, mask: Mask | null) => boolean;
  setClipChroma: (clipId: string, chroma: ChromaKey | null) => boolean;
}) {
  const live = useEditorStore((s) => s.project.clips.find((item) => item.id === clip.id)) ?? clip;
  const storedMask = live.mask ? normaliseMask(live.mask) : null;
  const storedChroma = live.chroma ? normaliseChroma(live.chroma) : null;

  // Local drafts: a slider drag updates them on every move and lands exactly one
  // store write per gesture, so the mask/chroma sections are one undo step each.
  const [mask, setMaskDraft] = useState<Mask | null>(storedMask);
  const [chroma, setChromaDraft] = useState<ChromaKey | null>(storedChroma);

  useEffect(() => {
    setMaskDraft(live.mask ? normaliseMask(live.mask) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follow the stored mask
  }, [clip.id, live.mask]);

  useEffect(() => {
    setChromaDraft(live.chroma ? normaliseChroma(live.chroma) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follow the stored chroma
  }, [clip.id, live.chroma]);

  const patchMask = (patch: Partial<Mask>) => {
    const base = mask ?? DEFAULT_MASK;
    setClipMask(live.id, normaliseMask({ ...base, ...patch }));
  };

  const patchChroma = (patch: Partial<ChromaKey>) => {
    const base = chroma ?? DEFAULT_CHROMA;
    setClipChroma(live.id, normaliseChroma({ ...base, ...patch }));
  };

  const pct = (value: number) => `${Math.round(value * 100)}%`;

  return (
    <>
      <InspectSection id="mask.shape" title="Mask" meta={mask ? mask.shape : 'off'}>
        <Toggle
          checked={Boolean(mask)}
          label="Geometry mask"
          description="Crops this clip to a shape"
          onChange={(checked) => setClipMask(live.id, checked ? { ...DEFAULT_MASK } : null)}
        />
        {mask ? (
          <>
            <Field label="Shape">
              <SelectInput
                value={mask.shape}
                aria-label="Mask shape"
                onChange={(event) => patchMask({ shape: event.target.value as MaskShape })}
              >
                {MASK_SHAPES.map((shape) => (
                  <option key={shape.id} value={shape.id}>
                    {shape.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <ControlRow label="Position X" value={pct(mask.x)}>
              <Slider
                ariaLabel="Mask position X"
                value={Math.round(mask.x * 100)}
                min={0}
                max={100}
                onChange={(value) => setMaskDraft((current) => (current ? { ...current, x: value / 100 } : current))}
                onCommit={(value) => patchMask({ x: value / 100 })}
                format={(value) => pct(value / 100)}
                hideValue
              />
            </ControlRow>
            <ControlRow label="Position Y" value={pct(mask.y)}>
              <Slider
                ariaLabel="Mask position Y"
                value={Math.round(mask.y * 100)}
                min={0}
                max={100}
                onChange={(value) => setMaskDraft((current) => (current ? { ...current, y: value / 100 } : current))}
                onCommit={(value) => patchMask({ y: value / 100 })}
                format={(value) => pct(value / 100)}
                hideValue
              />
            </ControlRow>
            <ControlRow label="Width" value={pct(mask.w)}>
              <Slider
                ariaLabel="Mask width"
                value={Math.round(mask.w * 100)}
                min={1}
                max={100}
                onChange={(value) => setMaskDraft((current) => (current ? { ...current, w: value / 100 } : current))}
                onCommit={(value) => patchMask({ w: value / 100 })}
                format={(value) => pct(value / 100)}
                hideValue
              />
            </ControlRow>
            <ControlRow label="Height" value={pct(mask.h)}>
              <Slider
                ariaLabel="Mask height"
                value={Math.round(mask.h * 100)}
                min={1}
                max={100}
                onChange={(value) => setMaskDraft((current) => (current ? { ...current, h: value / 100 } : current))}
                onCommit={(value) => patchMask({ h: value / 100 })}
                format={(value) => pct(value / 100)}
                hideValue
              />
            </ControlRow>
            <ControlRow label="Rotation" value={`${Math.round(mask.rotation)}°`}>
              <Slider
                ariaLabel="Mask rotation in degrees"
                value={Math.round(mask.rotation)}
                min={-180}
                max={180}
                onChange={(value) => setMaskDraft((current) => (current ? { ...current, rotation: value } : current))}
                onCommit={(value) => patchMask({ rotation: value })}
                format={(value) => `${Math.round(value)}°`}
                hideValue
              />
            </ControlRow>
            {mask.shape === 'linear' ? (
              <ControlRow label="Angle" value={`${Math.round(mask.angle)}°`}>
                <Slider
                  ariaLabel="Linear mask angle in degrees"
                  value={Math.round(mask.angle)}
                  min={-180}
                  max={180}
                  onChange={(value) => setMaskDraft((current) => (current ? { ...current, angle: value } : current))}
                  onCommit={(value) => patchMask({ angle: value })}
                  format={(value) => `${Math.round(value)}°`}
                  hideValue
                />
              </ControlRow>
            ) : null}
            {mask.shape === 'rect' ? (
              <ControlRow label="Rounded corners" value={pct(mask.roundness)}>
                <Slider
                  ariaLabel="Mask rounded corners"
                  value={Math.round(mask.roundness * 100)}
                  min={0}
                  max={100}
                  onChange={(value) =>
                    setMaskDraft((current) => (current ? { ...current, roundness: value / 100 } : current))
                  }
                  onCommit={(value) => patchMask({ roundness: value / 100 })}
                  format={(value) => pct(value / 100)}
                  hideValue
                />
              </ControlRow>
            ) : null}
            <ControlRow label="Feather" value={pct(mask.feather)}>
              <Slider
                ariaLabel="Mask feather"
                value={Math.round(mask.feather * 100)}
                min={0}
                max={100}
                onChange={(value) =>
                  setMaskDraft((current) => (current ? { ...current, feather: value / 100 } : current))
                }
                onCommit={(value) => patchMask({ feather: value / 100 })}
                format={(value) => pct(value / 100)}
                hideValue
              />
            </ControlRow>
            <Toggle
              checked={mask.invert}
              label="Invert mask"
              description="Keeps the outside of the shape"
              onChange={(checked) => patchMask({ invert: checked })}
            />
            <div className="edinsp__readouts">
              <div className="edinspect__prop-item">
                <span className="t-meta">X / Y</span>
                <span className="t-mono">{pct(mask.x)} / {pct(mask.y)}</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">W / H</span>
                <span className="t-mono">{pct(mask.w)} / {pct(mask.h)}</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">Feather</span>
                <span className="t-mono">{pct(mask.feather)}</span>
              </div>
              <div className="edinspect__prop-item">
                <span className="t-meta">Shape</span>
                <span className="t-mono">{mask.shape}</span>
              </div>
            </div>
          </>
        ) : null}
      </InspectSection>

      <InspectSection id="mask.chroma" title="Chroma key" meta={isChromaActive(chroma) ? 'live' : 'off'}>
        <Toggle
          checked={Boolean(chroma?.enabled)}
          label="Chroma key"
          description="Removes a green or blue screen"
          onChange={(checked) =>
            setClipChroma(live.id, checked ? { ...(chroma ?? DEFAULT_CHROMA), enabled: true } : null)
          }
        />
        {chroma?.enabled ? (
          <>
            <Field label="Key colour">
              <div className="edinsp__chips" role="group" aria-label="Chroma key colour">
                {CHROMA_COLORS.map((entry) => (
                  <GridButton
                    key={entry.id}
                    active={chroma.color === entry.id}
                    onClick={() => patchChroma({ color: entry.id as ChromaKeyColor })}
                  >
                    {entry.label}
                  </GridButton>
                ))}
                <GridButton active={chroma.color === 'custom'} onClick={() => patchChroma({ color: 'custom' })}>
                  Custom
                </GridButton>
              </div>
            </Field>
            {chroma.color === 'custom' ? (
              <Field label="Custom colour" hint="Any colour; the eyedropper is not needed for a flat screen.">
                <input
                  className="edinsp__color"
                  type="color"
                  value={chroma.custom}
                  aria-label="Custom key colour"
                  onChange={(event) => patchChroma({ custom: event.target.value })}
                />
              </Field>
            ) : null}
            <span className="edinsp__swatch-row">
              <span
                className="edinsp__swatch"
                style={{
                  background:
                    chroma.color === 'custom'
                      ? chroma.custom
                      : CHROMA_COLORS.find((entry) => entry.id === chroma.color)?.hex ?? DEFAULT_CHROMA.custom,
                }}
                aria-hidden="true"
              />
              <span className="edinsp__swatch-label t-mono">
                keying {chroma.color === 'custom' ? chroma.custom : chroma.color}
              </span>
            </span>
            <ControlRow label="Tolerance" value={pct(chroma.tolerance)}>
              <Slider
                ariaLabel="Chroma tolerance"
                value={Math.round(chroma.tolerance * 100)}
                min={0}
                max={100}
                onChange={(value) =>
                  setChromaDraft((current) => (current ? { ...current, tolerance: value / 100 } : current))
                }
                onCommit={(value) => patchChroma({ tolerance: value / 100 })}
                format={(value) => pct(value / 100)}
                hideValue
              />
            </ControlRow>
            <ControlRow label="Softness" value={pct(chroma.softness)}>
              <Slider
                ariaLabel="Chroma softness"
                value={Math.round(chroma.softness * 100)}
                min={0}
                max={100}
                onChange={(value) =>
                  setChromaDraft((current) => (current ? { ...current, softness: value / 100 } : current))
                }
                onCommit={(value) => patchChroma({ softness: value / 100 })}
                format={(value) => pct(value / 100)}
                hideValue
              />
            </ControlRow>
            <ControlRow label="Spill removal" value={pct(chroma.spill)}>
              <Slider
                ariaLabel="Chroma spill removal"
                value={Math.round(chroma.spill * 100)}
                min={0}
                max={100}
                onChange={(value) => setChromaDraft((current) => (current ? { ...current, spill: value / 100 } : current))}
                onCommit={(value) => patchChroma({ spill: value / 100 })}
                format={(value) => pct(value / 100)}
                hideValue
              />
            </ControlRow>
            <ControlRow label="Choke" value={pct(chroma.choke)}>
              <Slider
                ariaLabel="Chroma edge choke"
                value={Math.round(chroma.choke * 100)}
                min={0}
                max={100}
                onChange={(value) => setChromaDraft((current) => (current ? { ...current, choke: value / 100 } : current))}
                onCommit={(value) => patchChroma({ choke: value / 100 })}
                format={() => pct(chroma.choke)}
                hideValue
              />
            </ControlRow>
          </>
        ) : null}
      </InspectSection>
    </>
  );
}
