import { useEffect, useMemo, useState } from 'react';
import {
  Button,
  formatDuration,
  useToast,
} from '@/ui/primitives';
import {
  IconArrowRight,
  IconPlus,
} from '@/ui/icons';
import { getMotionCatalog, type MotionCatalogEntry } from '@/motion/catalog';
import { renderThumbnailDataUrl } from '@/motion/thumbnails';
import type { MotionCategory } from '@/motion/types';
import { useEditorStore } from '@/core/store';

export interface MotionPanelProps {
  onOpenMotionStudio?: () => void;
}

function defaultParams(entry: MotionCatalogEntry): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const p of entry.params) out[p.key] = p.default;
  return out;
}

function MotionTile({
  entry,
  onInsert,
}: {
  entry: MotionCatalogEntry;
  onInsert: (entry: MotionCatalogEntry) => void;
}) {
  const [thumb, setThumb] = useState<string>('');

  useEffect(() => {
    try {
      setThumb(renderThumbnailDataUrl(entry.id));
    } catch {
      setThumb('');
    }
  }, [entry.id]);

  return (
    <button
      type="button"
      className="motiontile"
      onClick={() => onInsert(entry)}
      title={`${entry.name} — ${entry.description}`}
    >
      <span className="motiontile__art">
        {thumb ? (
          <img
            src={thumb}
            alt=""
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            loading="lazy"
          />
        ) : (
          <span className="motiontile__empty" aria-hidden="true" />
        )}
      </span>
      <span className="motiontile__name">{entry.name}</span>
      <span className="motiontile__meta t-mono">{entry.defaultDuration.toFixed(1)}s</span>
    </button>
  );
}

export function MotionPanel({ onOpenMotionStudio }: MotionPanelProps) {
  const { toast } = useToast();
  const catalog = useMemo(() => getMotionCatalog(), []);
  const [category, setCategory] = useState<string>('all');
  const playhead = useEditorStore((s) => s.playback.time);
  const addClip = useEditorStore((s) => s.addClip);
  const addTrack = useEditorStore((s) => s.addTrack);

  const categories = useMemo(() => {
    const cats = new Set(catalog.map((t) => t.category));
    return ['all', ...Array.from(cats)];
  }, [catalog]);

  const visible = useMemo(
    () => (category === 'all' ? catalog : catalog.filter((t) => t.category === category)),
    [catalog, category],
  );

  const handleInsert = (entry: MotionCatalogEntry) => {
    const state = useEditorStore.getState();
    let overlay = state.project.tracks.find((t) => t.kind === 'overlay');
    if (!overlay) {
      const newId = addTrack('overlay', 'Overlay');
      overlay = useEditorStore.getState().project.tracks.find((t) => t.id === newId);
    }
    if (!overlay) {
      toast({ message: 'Could not create an overlay track for motion graphic.', tone: 'danger' });
      return;
    }

    const clipId = addClip({
      op: 'add_clip',
      trackId: overlay.id,
      kind: 'motion',
      start: playhead,
      duration: entry.defaultDuration,
      motion: {
        templateId: entry.id,
        params: defaultParams(entry),
        in: 'easeOut',
        out: 'easeIn',
      },
      label: entry.name,
    });

    if (clipId) {
      toast({
        message: `Added ${entry.name} at ${formatDuration(playhead)}.`,
        tone: 'success',
      });
    } else {
      toast({ message: 'Could not place clip at playhead.', tone: 'default' });
    }
  };

  return (
    <div className="panelstack">
      <div className="chips" role="radiogroup" aria-label="Motion category">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            role="radio"
            aria-checked={category === cat}
            className={`chip ${category === cat ? 'is-checked' : ''}`.trim()}
            onClick={() => setCategory(cat)}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="motiongrid">
        {visible.map((template) => (
          <MotionTile
            key={template.id}
            entry={template}
            onInsert={handleInsert}
          />
        ))}
      </div>

      <p className="panelnote">
        Click a template to insert it on the overlay track at the playhead. Edit parameters in the inspector or open the full Motion studio.
      </p>

      <Button
        variant="secondary"
        size="sm"
        block
        onClick={onOpenMotionStudio}
        iconRight={<IconArrowRight size={13} />}
      >
        Open Motion studio
      </Button>
    </div>
  );
}
