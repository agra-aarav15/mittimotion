import { useState } from 'react';
import {
  Button,
  Field,
  Slider,
  Tag,
  useToast,
} from '@/ui/primitives';
import {
  IconTransition,
} from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import type { Transition, TransitionType } from '@/core/types';

export const REAL_TRANSITIONS: Array<{ id: TransitionType; label: string; note: string }> = [
  { id: 'cut', label: 'Cut', note: 'hard cut (no overlap)' },
  { id: 'fade', label: 'Cross fade', note: 'smooth opacity dissolve' },
  { id: 'dip', label: 'Dip to black', note: 'fades to black then in' },
  { id: 'wipe-left', label: 'Wipe left', note: 'pushes edge left' },
  { id: 'wipe-right', label: 'Wipe right', note: 'pushes edge right' },
  { id: 'slide-up', label: 'Slide up', note: 'pushes upward' },
  { id: 'zoom-in', label: 'Zoom in', note: 'scales into next shot' },
];

export function TransitionsPanel() {
  const { toast } = useToast();
  const selectedClipIds = useEditorStore((s) => s.selection.clipIds);
  const project = useEditorStore((s) => s.project);
  const setTransition = useEditorStore((s) => s.setTransition);

  const selectedClipId = selectedClipIds[0];
  const selectedClip = project.clips.find((c) => c.id === selectedClipId);

  const [selectedType, setSelectedType] = useState<TransitionType>('fade');
  const [edge, setEdge] = useState<'in' | 'out'>('in');
  const [duration, setDuration] = useState<number>(0.4);

  const handleApply = () => {
    if (!selectedClip) {
      toast({ message: 'Select a clip on the timeline first.', tone: 'default' });
      return;
    }

    const transitionPayload: Transition | null =
      selectedType === 'cut' ? null : { type: selectedType, duration };

    const success = setTransition(selectedClip.id, edge, transitionPayload);

    if (success) {
      const transLabel = REAL_TRANSITIONS.find((t) => t.id === selectedType)?.label ?? selectedType;
      toast({
        message: selectedType === 'cut'
          ? `Removed transition from ${edge === 'in' ? 'start' : 'end'} of clip.`
          : `Applied ${transLabel} (${edge.toUpperCase()} · ${duration.toFixed(2)}s).`,
        tone: 'success',
      });
    } else {
      toast({
        message: 'Transition needs room on the neighbouring clip — trim it or shorten the transition duration.',
        tone: 'default',
      });
    }
  };

  return (
    <div className="panelstack">
      <div className="panel-blockhead">
        <span className="t-eyebrow">Transition library</span>
        {selectedClip ? (
          <Tag tone="outline">{selectedClip.label ?? selectedClip.kind}</Tag>
        ) : (
          <span className="t-meta">no clip selected</span>
        )}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' }}>
        <button
          type="button"
          className={`chip ${edge === 'in' ? 'is-checked' : ''}`.trim()}
          style={{ width: '100%', textAlign: 'center', justifyContent: 'center' }}
          onClick={() => setEdge('in')}
        >
          In (Lead-in)
        </button>
        <button
          type="button"
          className={`chip ${edge === 'out' ? 'is-checked' : ''}`.trim()}
          style={{ width: '100%', textAlign: 'center', justifyContent: 'center' }}
          onClick={() => setEdge('out')}
        >
          Out (Lead-out)
        </button>
      </div>

      <ul className="transitionlist" role="radiogroup" aria-label="Transition type">
        {REAL_TRANSITIONS.map((transition) => (
          <li key={transition.id}>
            <button
              type="button"
              role="radio"
              aria-checked={selectedType === transition.id}
              className={`transitionrow ${selectedType === transition.id ? 'is-checked' : ''}`.trim()}
              onClick={() => setSelectedType(transition.id)}
            >
              <span className="transitionrow__icon" aria-hidden="true">
                <IconTransition size={15} />
              </span>
              <span className="transitionrow__main">
                <span className="transitionrow__label">{transition.label}</span>
                <span className="transitionrow__note t-mono">{transition.note}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      {selectedType !== 'cut' ? (
        <Field label="Duration" hint="Length of the overlap dissolve">
          <Slider
            ariaLabel="Transition duration"
            value={duration}
            min={0.1}
            max={2.0}
            step={0.05}
            onChange={setDuration}
            format={(v) => `${v.toFixed(2)}s`}
          />
        </Field>
      ) : null}

      <p className="panelnote">
        Transitions dissolve or wipe between adjacent media clips. Durations clamp to available head/tail handles.
      </p>

      <Button
        variant="primary"
        size="sm"
        block
        disabled={!selectedClip}
        onClick={handleApply}
      >
        {selectedClip
          ? selectedType === 'cut'
            ? `Remove ${edge} transition`
            : `Apply ${edge} transition`
          : 'Select a clip on timeline'}
      </Button>
    </div>
  );
}
