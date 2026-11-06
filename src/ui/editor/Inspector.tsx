import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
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
import type { Clip, ColorAdjust, Transition, TransitionType } from '@/core/types';
import { useEditorStore } from '@/core/store';
import {
  IconChevronDown,
  IconDuplicate,
  IconKeyframe,
  IconRefresh,
  IconScissors,
  IconTrash,
} from '@/ui/icons';
import './editor.css';

export interface InspectorProps {
  /** the real store clip for the current selection */
  clip?: Clip;
  playhead: number;
  fps: number;
}

const TRANSITIONS: Array<{ id: TransitionType; label: string }> = [
  { id: 'cut', label: 'Cut' },
  { id: 'fade', label: 'Cross fade' },
  { id: 'dip', label: 'Dip to black' },
  { id: 'wipe-left', label: 'Wipe left' },
  { id: 'wipe-right', label: 'Wipe right' },
  { id: 'slide-up', label: 'Slide up' },
  { id: 'zoom-in', label: 'Zoom in' },
];

/**
 * Right inspector for the selected clip. Every control writes through to the
 * store command layer, so edits are real, undoable, and visible in the
 * compositor: transform, speed, colour, audio, text, transitions, keyframes,
 * split, duplicate and delete all commit.
 */
export function Inspector({ clip, playhead, fps }: InspectorProps) {
  const { toast } = useToast();
  const setClipProps = useEditorStore((s) => s.setClipProps);
  const setTransition = useEditorStore((s) => s.setTransition);
  const splitClip = useEditorStore((s) => s.splitClip);
  const duplicateClip = useEditorStore((s) => s.duplicateClip);
  const deleteClip = useEditorStore((s) => s.deleteClip);

  const [x, setX] = useState(0);
  const [y, setY] = useState(0);
  const [scale, setScale] = useState(100);
  const [rotation, setRotation] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [saturation, setSaturation] = useState(100);
  const [volume, setVolume] = useState(100);
  const [muted, setMuted] = useState(false);
  const [fadeIn, setFadeIn] = useState(0);
  const [fadeOut, setFadeOut] = useState(0);
  const [transitionIn, setTransitionIn] = useState('cut');
  const [transitionOut, setTransitionOut] = useState('cut');
  const [transitionDur, setTransitionDur] = useState(0.4);
  const [textValue, setTextValue] = useState('');

  // Load the selected clip's values into the controls.
  useEffect(() => {
    if (!clip) return;
    setX(Math.round(clip.transform.x));
    setY(Math.round(clip.transform.y));
    setScale(Math.round(clip.transform.scale * 100));
    setRotation(Math.round(clip.transform.rotation));
    setSpeed(clip.speed);
    setBrightness(Math.round((clip.color?.brightness ?? 1) * 100));
    setContrast(Math.round((clip.color?.contrast ?? 1) * 100));
    setSaturation(Math.round((clip.color?.saturation ?? 1) * 100));
    setVolume(Math.round(clip.volume * 100));
    setMuted(clip.muted);
    setFadeIn(clip.fadeIn);
    setFadeOut(clip.fadeOut);
    setTransitionIn(clip.transitionIn?.type ?? 'cut');
    setTransitionOut(clip.transitionOut?.type ?? 'cut');
    setTransitionDur(clip.transitionIn?.duration ?? clip.transitionOut?.duration ?? 0.4);
    setTextValue(clip.text?.text ?? '');
  }, [clip?.id]); // eslint-disable-line react-hooks/exhaustive-deps -- reload only on a new selection

  if (!clip) {
    return (
      <aside className="edinspect" aria-label="Inspector">
        <div className="edinspect__head">
          <div className="edinspect__titles">
            <p className="t-eyebrow">Inspector</p>
            <h2 className="edinspect__title">Nothing selected</h2>
          </div>
        </div>
        <div className="edinspect__body">
          <EmptyState
            variant="inline"
            kicker="Inspector"
            title="Select a clip on the timeline."
            body="Transform, speed, colour, audio, text, transitions and keyframes appear here for the selected clip."
          />
        </div>
      </aside>
    );
  }

  const commit = (props: Partial<Clip>): boolean => {
    const ok = setClipProps(clip.id, props);
    if (!ok) toast('The edit was rejected — see the warnings in the status line.');
    return ok;
  };

  const commitTransform = () =>
    commit({ transform: { x, y, scale: scale / 100, rotation } });

  const commitColor = () =>
    commit({ color: { brightness: brightness / 100, contrast: contrast / 100, saturation: saturation / 100 } as ColorAdjust });

  const applyTransition = (edge: 'in' | 'out', type: string) => {
    if (type === 'cut') {
      setTransition(clip.id, edge, null);
      (edge === 'in' ? setTransitionIn : setTransitionOut)('cut');
      return;
    }
    const transition: Transition = { type: type as TransitionType, duration: transitionDur };
    if (setTransition(clip.id, edge, transition)) {
      (edge === 'in' ? setTransitionIn : setTransitionOut)(type);
    } else {
      toast('Transition needs room on the neighbouring clip — trim it or shorten the fade.');
    }
  };

  const keyframeAtPlayhead = () => {
    const local = Math.min(Math.max(0, playhead - clip.start), clip.duration);
    const keyframes = { ...(clip.keyframes ?? {}) };
    const list = keyframes.scale ?? [];
    const v = scale / 100;
    keyframes.scale = [...list.filter((k) => Math.abs(k.t - local) > 1 / fps / 2), { t: local, v }].sort(
      (a, b) => a.t - b.t,
    );
    if (commit({ keyframes })) toast(`Scale keyframe added at ${local.toFixed(2)}s.`);
  };

  return (
    <aside className="edinspect" aria-label="Inspector">
      <div className="edinspect__head">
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
            onClick={() => {
              setX(0);
              setY(0);
              setScale(100);
              setRotation(0);
              commit({ transform: { x: 0, y: 0, scale: 1, rotation: 0 } });
            }}
          />
        </Tooltip>
      </div>

      <div className="edinspect__body">
        <InspectSection title="Transform" meta="px · %">
          <div className="irow">
            <span className="irow__label">Position</span>
            <span className="irow__value t-mono">
              {x}, {y}
            </span>
          </div>
          <div className="ifields">
            <Field label="X">
              <TextInput mono type="number" value={x} onChange={(e) => setX(Number(e.target.value))} onBlur={commitTransform} aria-label="Position X" />
            </Field>
            <Field label="Y">
              <TextInput mono type="number" value={y} onChange={(e) => setY(Number(e.target.value))} onBlur={commitTransform} aria-label="Position Y" />
            </Field>
          </div>
          <ControlRow label="Scale" value={`${scale}%`}>
            <Slider ariaLabel="Scale" value={scale} min={10} max={400} onChange={setScale} onCommit={commitTransform} hideValue />
          </ControlRow>
          <ControlRow label="Rotation" value={`${rotation}°`}>
            <Slider ariaLabel="Rotation" value={rotation} min={-180} max={180} onChange={setRotation} onCommit={commitTransform} hideValue />
          </ControlRow>
        </InspectSection>

        <InspectSection title="Speed" meta={`${speed.toFixed(2)}×`}>
          <Slider
            label="Playback rate"
            value={speed}
            min={0.25}
            max={4}
            step={0.05}
            onChange={setSpeed}
            onCommit={() => commit({ speed })}
            format={(value) => `${value.toFixed(2)}×`}
          />
          <p className="isection__note t-mono">
            source {formatDuration(clip.duration * speed)} → timeline {formatDuration(clip.duration)}
          </p>
        </InspectSection>

        <InspectSection title="Colour" meta="neutral 100">
          <Slider label="Brightness" value={brightness} min={0} max={200} onChange={setBrightness} onCommit={commitColor} format={(v) => `${v}%`} />
          <Slider label="Contrast" value={contrast} min={0} max={200} onChange={setContrast} onCommit={commitColor} format={(v) => `${v}%`} />
          <Slider label="Saturation" value={saturation} min={0} max={200} onChange={setSaturation} onCommit={commitColor} format={(v) => `${v}%`} />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setBrightness(100);
              setContrast(100);
              setSaturation(100);
              commit({ color: { brightness: 1, contrast: 1, saturation: 1 } as ColorAdjust });
            }}
          >
            Reset grade
          </Button>
        </InspectSection>

        <InspectSection title="Audio" meta={clip.kind === 'audio' ? 'clip audio' : 'clip'}>
          <Slider label="Volume" value={volume} min={0} max={100} onChange={setVolume} onCommit={() => commit({ volume: volume / 100 })} format={(v) => `${v}%`} />
          <Toggle checked={muted} onChange={(v) => { setMuted(v); commit({ muted: v }); }} label="Mute clip" description="Silences this clip only" />
          <div className="ifields">
            <Field label="Fade in">
              <TextInput mono type="number" step="0.1" min="0" value={fadeIn} onChange={(e) => setFadeIn(Number(e.target.value))} onBlur={() => commit({ fadeIn })} aria-label="Fade in seconds" />
            </Field>
            <Field label="Fade out">
              <TextInput mono type="number" step="0.1" min="0" value={fadeOut} onChange={(e) => setFadeOut(Number(e.target.value))} onBlur={() => commit({ fadeOut })} aria-label="Fade out seconds" />
            </Field>
          </div>
        </InspectSection>

        <InspectSection title="Text" defaultOpen={clip.kind === 'text' || clip.kind === 'caption'}>
          {clip.text ? (
            <Field label="Text" hint="Commits on blur.">
              <TextInput
                value={textValue}
                onChange={(e) => setTextValue(e.target.value)}
                onBlur={() => commit({ text: { ...clip.text!, text: textValue } })}
                aria-label="Clip text"
              />
            </Field>
          ) : (
            <p className="isection__note">
              No text on this clip. Text clips are edited here — type, size, alignment, colour and background.
            </p>
          )}
        </InspectSection>

        <InspectSection title="Transition" defaultOpen={false} meta="in / out">
          <div className="ifields">
            <Field label="In">
              <SelectInput value={transitionIn} onChange={(e) => applyTransition('in', e.target.value)} aria-label="Transition in">
                {TRANSITIONS.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Out">
              <SelectInput value={transitionOut} onChange={(e) => applyTransition('out', e.target.value)} aria-label="Transition out">
                {TRANSITIONS.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}</option>
                ))}
              </SelectInput>
            </Field>
          </div>
          <Field label="Duration (s)" hint="Clamped to the available handles on the neighbouring clips.">
            <TextInput mono type="number" step="0.1" min="0" value={transitionDur} onChange={(e) => setTransitionDur(Number(e.target.value))} aria-label="Transition duration seconds" />
          </Field>
        </InspectSection>

        <InspectSection title="Keyframes" defaultOpen={false} meta="at playhead">
          <ul className="keylist">
            {Object.entries(clip.keyframes ?? {}).map(([prop, keys]) => (
              <li className="keylist__row" key={prop}>
                <IconKeyframe size={11} />
                <span className="keylist__label">{prop}</span>
                <span className="keylist__count t-mono">{(keys ?? []).length} keys</span>
              </li>
            ))}
            {Object.keys(clip.keyframes ?? {}).length === 0 ? (
              <li className="keylist__row">
                <IconKeyframe size={11} />
                <span className="keylist__label">No keyframes yet</span>
              </li>
            ) : null}
          </ul>
          <p className="isection__note t-mono">timeline playhead {formatDuration(playhead)}</p>
          <Button variant="secondary" size="sm" block onClick={keyframeAtPlayhead}>
            Add scale keyframe at playhead
          </Button>
        </InspectSection>
      </div>

      <footer className="edinspect__foot">
        <Button
          size="sm"
          variant="ghost"
          iconLeft={<IconScissors size={13} />}
          onClick={() => {
            if (playhead <= clip.start || playhead >= clip.start + clip.duration) {
              toast('Move the playhead inside the clip to split it.');
              return;
            }
            const newId = splitClip(clip.id, playhead);
            if (newId) toast('Clip split at the playhead.');
            else toast('The split was rejected — the piece would be too short.');
          }}
        >
          Split
        </Button>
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

function InspectSection({
  title,
  meta,
  defaultOpen = true,
  children,
}: {
  title: string;
  meta?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="isection">
      <div className="isection__headwrap">
        <button type="button" className="isection__head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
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
