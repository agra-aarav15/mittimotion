import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  Button,
  EmptyState,
  Field,
  IconButton,
  SelectInput,
  Slider,
  Tag,
  TextInput,
  Toggle,
  Tooltip,
  formatDuration,
  useToast,
} from '@/ui/primitives';
import { MOCK_TRANSITIONS, type UiClip } from '@/ui/mock';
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
  selectedClip?: UiClip;
  playhead: number;
  fps: number;
}

/**
 * Right inspector. Sections mirror the clip model: transform, speed, colour,
 * audio, text, transition, keyframes. Everything here is UI state until the
 * command layer lands; controls that need the store say so.
 */
export function Inspector({ selectedClip, playhead, fps }: InspectorProps) {
  const { toast } = useToast();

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

  const wantsStore = (what: string) => toast(`${what} is wired when the editor core lands (M2).`);

  if (!selectedClip) {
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

  return (
    <aside className="edinspect" aria-label="Inspector">
      <div className="edinspect__head">
        <div className="edinspect__titles">
          <p className="t-eyebrow">Inspector</p>
          <h2 className="edinspect__title" title={selectedClip.label}>
            {selectedClip.label}
          </h2>
          <p className="edinspect__meta t-mono">
            {selectedClip.kind} · {formatDuration(selectedClip.durationSec)} · starts{' '}
            {formatDuration(selectedClip.startSec)}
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
              toast('Transform reset. Nothing is committed until the editor core lands (M2).');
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
            <KeyframeButton label="Keyframe position" onClick={() => wantsStore('Position keyframing')} />
          </div>
          <div className="ifields">
            <Field label="X">
              <TextInput mono type="number" value={x} onChange={(event) => setX(Number(event.target.value))} aria-label="Position X" />
            </Field>
            <Field label="Y">
              <TextInput mono type="number" value={y} onChange={(event) => setY(Number(event.target.value))} aria-label="Position Y" />
            </Field>
          </div>
          <ControlRow label="Scale" value={`${scale}%`} onKeyframe={() => wantsStore('Scale keyframing')}>
            <Slider ariaLabel="Scale" value={scale} min={10} max={400} onChange={setScale} hideValue />
          </ControlRow>
          <ControlRow label="Rotation" value={`${rotation}°`} onKeyframe={() => wantsStore('Rotation keyframing')}>
            <Slider ariaLabel="Rotation" value={rotation} min={-180} max={180} onChange={setRotation} hideValue />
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
            format={(value) => `${value.toFixed(2)}×`}
          />
          <p className="isection__note t-mono">
            source {formatDuration(selectedClip.durationSec * speed)} → timeline{' '}
            {formatDuration(selectedClip.durationSec)}
          </p>
        </InspectSection>

        <InspectSection title="Colour" meta="neutral 100">
          <Slider label="Brightness" value={brightness} min={0} max={200} onChange={setBrightness} format={(v) => `${v}%`} />
          <Slider label="Contrast" value={contrast} min={0} max={200} onChange={setContrast} format={(v) => `${v}%`} />
          <Slider label="Saturation" value={saturation} min={0} max={200} onChange={setSaturation} format={(v) => `${v}%`} />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setBrightness(100);
              setContrast(100);
              setSaturation(100);
            }}
          >
            Reset grade
          </Button>
        </InspectSection>

        <InspectSection title="Audio" meta={selectedClip.kind === 'audio' ? 'clip audio' : 'clip'}>
          <Slider label="Volume" value={volume} min={0} max={100} onChange={setVolume} format={(v) => `${v}%`} />
          <Toggle checked={muted} onChange={setMuted} label="Mute clip" description="Silences this clip only" />
          <div className="ifields">
            <Field label="Fade in">
              <TextInput mono type="number" step="0.1" min="0" value={fadeIn} onChange={(e) => setFadeIn(Number(e.target.value))} aria-label="Fade in seconds" />
            </Field>
            <Field label="Fade out">
              <TextInput mono type="number" step="0.1" min="0" value={fadeOut} onChange={(e) => setFadeOut(Number(e.target.value))} aria-label="Fade out seconds" />
            </Field>
          </div>
        </InspectSection>

        <InspectSection title="Text" defaultOpen={false}>
          {selectedClip.kind === 'text' ? (
            <Field label="Text" hint="Text styling lands with the renderer (M2).">
              <TextInput value={selectedClip.label} readOnly aria-label="Clip text" />
            </Field>
          ) : (
            <p className="isection__note">
              No text clip selected. Text clips are edited here — type, size, alignment, colour and
              background.
            </p>
          )}
        </InspectSection>

        <InspectSection title="Transition" defaultOpen={false} meta="in / out">
          <div className="ifields">
            <Field label="In">
              <SelectInput value={transitionIn} onChange={(e) => setTransitionIn(e.target.value)} aria-label="Transition in">
                {MOCK_TRANSITIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
            <Field label="Out">
              <SelectInput value={transitionOut} onChange={(e) => setTransitionOut(e.target.value)} aria-label="Transition out">
                {MOCK_TRANSITIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </SelectInput>
            </Field>
          </div>
          <Field label="Duration (s)" hint="Clamped to the available handles on the neighbouring clips.">
            <TextInput mono type="number" step="0.1" min="0" value={transitionDur} onChange={(e) => setTransitionDur(Number(e.target.value))} aria-label="Transition duration seconds" />
          </Field>
        </InspectSection>

        <InspectSection title="Keyframes" defaultOpen={false} meta={playhead ? 'at playhead' : ''}>
          <ul className="keylist">
            {[
              { label: 'Scale', count: 3 },
              { label: 'Opacity', count: 2 },
              { label: 'Volume', count: 0 },
            ].map((row) => (
              <li className="keylist__row" key={row.label}>
                <IconKeyframe size={11} />
                <span className="keylist__label">{row.label}</span>
                <span className="keylist__count t-mono">{row.count} keys</span>
              </li>
            ))}
          </ul>
          <p className="isection__note t-mono">timeline playhead {formatDuration(playhead)}</p>
          <Button variant="secondary" size="sm" block onClick={() => wantsStore('Keyframe editing')}>
            Add keyframe at playhead
          </Button>
        </InspectSection>
      </div>

      <footer className="edinspect__foot">
        <Button size="sm" variant="ghost" iconLeft={<IconScissors size={13} />} onClick={() => wantsStore('Split')}>
          Split
        </Button>
        <Button size="sm" variant="ghost" iconLeft={<IconDuplicate size={13} />} onClick={() => wantsStore('Duplicate')}>
          Duplicate
        </Button>
        <span className="u-spacer" />
        <Button size="sm" variant="ghost" className="is-danger" iconLeft={<IconTrash size={13} />} onClick={() => wantsStore('Delete')}>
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

function KeyframeButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <Tooltip label={`${label} — M2`} side="left">
      <IconButton label={label} size="xs" icon={<IconKeyframe size={10} />} onClick={onClick} />
    </Tooltip>
  );
}

function ControlRow({
  label,
  value,
  onKeyframe,
  children,
}: {
  label: string;
  value: string;
  onKeyframe: () => void;
  children: ReactNode;
}) {
  return (
    <div className="icontrol">
      <div className="irow">
        <span className="irow__label">{label}</span>
        <span className="irow__value t-mono">{value}</span>
        <KeyframeButton label={`Keyframe ${label.toLowerCase()}`} onClick={onKeyframe} />
      </div>
      {children}
    </div>
  );
}
