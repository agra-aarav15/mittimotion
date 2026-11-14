/**
 * Motion graphics studio.
 *
 * The template library rendered live: every card draws its real thumbnail with
 * the same canvas code the compositor uses, so what you pick is what you get.
 * Adding a template inserts a motion clip on the overlay track at the playhead
 * with typed parameters you can edit here or in the inspector.
 */
import { useEffect, useMemo, useState } from 'react';
import { ScreenChrome } from '@/ui/shell/ScreenChrome';
import { Button, Field, Select, Slider, Tag, TextInput, useToast } from '@/ui/primitives';
import { IconArrowLeft, IconPlus } from '@/ui/icons';
import { getMotionCatalog, type MotionCatalogEntry, type MotionCatalogParam } from '@/motion/catalog';
import { renderThumbnailDataUrl } from '@/motion/thumbnails';
import type { MotionCategory } from '@/motion/types';
import { useEditorStore } from '@/core/store';
import './screens.css';
import './motionScreen.css';

export interface MotionScreenProps {
  onBackToEditor?: () => void;
  onOpenLibrary?: () => void;
  onOpenSettings?: () => void;
  onCommandPalette?: () => void;
  platformLabel?: string;
}

function defaultParams(entry: MotionCatalogEntry): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const p of entry.params) out[p.key] = p.default;
  return out;
}

export default function MotionScreen({
  onBackToEditor,
  onOpenLibrary,
  onOpenSettings,
  onCommandPalette,
  platformLabel = 'local-first',
}: MotionScreenProps) {
  const { toast } = useToast();
  const catalog = useMemo(() => getMotionCatalog(), []);
  const [category, setCategory] = useState<'all' | MotionCategory>('all');
  const [selectedId, setSelectedId] = useState<string>(catalog[0]?.id ?? '');
  const [params, setParams] = useState<Record<string, string | number | boolean>>({});
  const [duration, setDuration] = useState(3);

  const selected = useMemo(() => catalog.find((e) => e.id === selectedId) ?? catalog[0], [catalog, selectedId]);
  const playhead = useEditorStore((s) => s.playback.time);

  useEffect(() => {
    if (!selected) return;
    setParams(defaultParams(selected));
    setDuration(selected.defaultDuration);
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const categories = useMemo(() => {
    const set = new Set(catalog.map((e) => e.category));
    return ['all', ...Array.from(set)] as Array<'all' | MotionCategory>;
  }, [catalog]);

  const visible = useMemo(
    () => (category === 'all' ? catalog : catalog.filter((e) => e.category === category)),
    [catalog, category],
  );

  const add = () => {
    if (!selected) return;
    const state = useEditorStore.getState();
    let overlay = state.project.tracks.find((t) => t.kind === 'overlay');
    if (!overlay) {
      const newId = state.addTrack('overlay', 'Overlay');
      overlay = useEditorStore.getState().project.tracks.find((t) => t.id === newId);
    }
    if (!overlay) {
      toast('Could not create an overlay track.');
      return;
    }
    const clipId = state.addClip({
      op: 'add_clip',
      trackId: overlay.id,
      kind: 'motion',
      start: playhead,
      duration,
      motion: { templateId: selected.id, params, in: 'easeOut', out: 'easeIn' },
      label: selected.name,
    });
    if (clipId) {
      toast({ message: `${selected.name} added at ${playhead.toFixed(2)}s.`, tone: 'success' });
      onBackToEditor?.();
    } else {
      toast('Could not add the motion clip — check the overlay track.');
    }
  };

  return (
    <ScreenChrome
      active="none"
      onOpenLibrary={onOpenLibrary}
      onOpenSettings={onOpenSettings}
      onCommandPalette={onCommandPalette}
      platformLabel={platformLabel}
    >
      <div className="mtscreen">
        <div className="mtscreen__head">
          <div>
            <p className="t-eyebrow">Design</p>
            <h1 className="mtscreen__title">Motion graphics</h1>
          </div>
          {onBackToEditor ? (
            <Button variant="ghost" size="sm" iconLeft={<IconArrowLeft size={14} />} onClick={onBackToEditor}>
              Back to editor
            </Button>
          ) : null}
        </div>

        <div className="mtfilter" role="tablist" aria-label="Template categories">
          {categories.map((c) => (
            <button
              key={c}
              type="button"
              role="tab"
              aria-selected={c === category}
              className={`mtfilter__chip ${c === category ? 'is-active' : ''}`.trim()}
              onClick={() => setCategory(c)}
            >
              {c}
            </button>
          ))}
        </div>

        <div className="mtscreen__grid">
          <div className="mtgrid" role="listbox" aria-label="Templates">
            {visible.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="option"
                aria-selected={entry.id === selectedId}
                className={`mtcard ${entry.id === selectedId ? 'is-selected' : ''}`.trim()}
                onClick={() => setSelectedId(entry.id)}
              >
                <span className="mtcard__thumb">
                  <Thumbnail entry={entry} />
                </span>
                <span className="mtcard__name">{entry.name}</span>
                <span className="mtcard__cat t-mono">{entry.category}</span>
              </button>
            ))}
          </div>

          <section className="mtpanel" aria-label="Template parameters">
            {selected ? (
              <>
                <div className="mtpanel__head">
                  <h2 className="mtpanel__title">{selected.name}</h2>
                  <Tag tone="outline">{selected.minDuration}–{selected.maxDuration}s</Tag>
                </div>
                <p className="mtpanel__desc">{selected.description}</p>

                <Field label="Duration (s)">
                  <Slider
                    ariaLabel="Duration"
                    value={duration}
                    min={selected.minDuration}
                    max={selected.maxDuration}
                    step={0.1}
                    onChange={setDuration}
                    format={(v) => `${v.toFixed(1)}s`}
                  />
                </Field>

                {selected.params.map((p) => (
                  <ParamControl key={p.key} param={p} value={params[p.key]} onChange={(v) => setParams((s) => ({ ...s, [p.key]: v }))} />
                ))}

                <div className="mtpanel__foot">
                  <span className="t-meta t-mono">inserts at playhead {playhead.toFixed(2)}s</span>
                  <Button variant="primary" size="sm" iconLeft={<IconPlus size={14} />} onClick={add}>
                    Add to timeline
                  </Button>
                </div>
              </>
            ) : (
              <p className="t-meta">No templates available.</p>
            )}
          </section>
        </div>
      </div>
    </ScreenChrome>
  );
}

function ParamControl({
  param,
  value,
  onChange,
}: {
  param: MotionCatalogParam;
  value: string | number | boolean | undefined;
  onChange: (v: string | number | boolean) => void;
}) {
  if (param.type === 'boolean') {
    return (
      <Field label={param.label}>
        <Select
          ariaLabel={param.label}
          value={String(value ?? param.default)}
          onChange={(v) => onChange(v === 'true')}
          options={[
            { value: 'true', label: 'On' },
            { value: 'false', label: 'Off' },
          ]}
        />
      </Field>
    );
  }
  if (param.type === 'select' && param.options) {
    return (
      <Field label={param.label}>
        <Select
          ariaLabel={param.label}
          value={String(value ?? param.default)}
          onChange={(v) => onChange(v)}
          options={param.options.map((o) => ({ value: o, label: o }))}
        />
      </Field>
    );
  }
  if (param.type === 'number') {
    return (
      <Field label={param.label}>
        <Slider
          ariaLabel={param.label}
          value={Number(value ?? param.default)}
          min={param.min ?? 0}
          max={param.max ?? 1}
          step={param.step ?? 0.01}
          onChange={onChange}
        />
      </Field>
    );
  }
  return (
    <Field label={param.label}>
      <TextInput value={String(value ?? param.default)} onChange={(e) => onChange(e.target.value)} aria-label={param.label} />
    </Field>
  );
}

/** Live thumbnail drawn with the same template code the compositor uses. */
function Thumbnail({ entry }: { entry: MotionCatalogEntry }) {
  const [src, setSrc] = useState<string>('');
  useEffect(() => {
    try {
      setSrc(renderThumbnailDataUrl(entry.id));
    } catch {
      setSrc('');
    }
  }, [entry.id]);
  if (!src) return <span className="mtthumb mtthumb--empty" aria-hidden="true" />;
  return <img className="mtthumb" src={src} alt={`${entry.name} preview`} loading="lazy" />;
}
