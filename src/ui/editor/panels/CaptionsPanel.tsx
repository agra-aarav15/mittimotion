import { useMemo, useState } from 'react';
import {
  Button,
  Tag,
  TextInput,
  formatDuration,
  useToast,
} from '@/ui/primitives';
import {
  IconArrowRight,
  IconMic,
  IconPlus,
  IconTrash,
} from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import type { CaptionCue, CaptionStyle } from '@/core/types';
import { DEFAULT_CAPTION_STYLE } from '@/core/types';
import { readSourceBytes, sourceForAsset } from '@/media/source';
import { createTranscriber } from '@/ai/analysis/transcript';

export interface CaptionsPanelProps {
  fps: number;
  onOpenCaptions?: () => void;
  onOpenSettings?: () => void;
}

export function CaptionsPanel({
  fps,
  onOpenCaptions,
  onOpenSettings,
}: CaptionsPanelProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playback.time);
  const setClipProps = useEditorStore((s) => s.setClipProps);
  const applyOps = useEditorStore((s) => s.applyOps);
  const [transcribing, setTranscribing] = useState(false);

  const captionClip = useMemo(
    () => project.clips.find((c) => c.kind === 'caption' && c.caption),
    [project],
  );

  const cues: CaptionCue[] = captionClip?.caption?.cues ?? [];
  const style: CaptionStyle = captionClip?.caption?.style ?? DEFAULT_CAPTION_STYLE;

  const commitCues = (nextCues: CaptionCue[]) => {
    if (captionClip) {
      setClipProps(captionClip.id, {
        caption: { cues: nextCues, style },
      });
    } else {
      applyOps('Add captions', [
        { op: 'add_captions', cues: nextCues, style },
      ]);
    }
  };

  const handleAddCue = () => {
    const last = cues[cues.length - 1];
    const start = last ? Math.max(last.end, playhead) : playhead;
    const newCue: CaptionCue = {
      start: Math.round(start * 100) / 100,
      end: Math.round((start + 2.0) * 100) / 100,
      text: 'New subtitle cue',
    };
    commitCues([...cues, newCue]);
  };

  const handleUpdateText = (index: number, newText: string) => {
    const updated = cues.map((cue, i) => (i === index ? { ...cue, text: newText } : cue));
    commitCues(updated);
  };

  const handleDeleteCue = (index: number) => {
    const updated = cues.filter((_, i) => i !== index);
    commitCues(updated);
  };

  const handleTranscribe = async () => {
    const audioClip = project.clips.find((c) => c.kind === 'audio' || c.kind === 'video');
    if (!audioClip?.mediaId) {
      toast({
        message: 'No video or audio clip found on timeline to transcribe.',
        tone: 'default',
      });
      return;
    }
    const asset = project.media.find((m) => m.id === audioClip.mediaId);
    if (!asset) {
      toast({ message: 'Media asset not found in project bin.', tone: 'danger' });
      return;
    }

    setTranscribing(true);
    try {
      const transcriber = createTranscriber();
      const audioBytes = await readSourceBytes(sourceForAsset(asset));
      const res = await transcriber({
        audio: audioBytes,
        mimeType: asset.kind === 'audio' ? 'audio/wav' : 'video/mp4',
        filename: asset.fileName,
      });

      if (res.segments.length > 0) {
        const generatedCues: CaptionCue[] = res.segments.map((seg) => ({
          start: Math.round(seg.start * 100) / 100,
          end: Math.round(seg.end * 100) / 100,
          text: seg.text.trim(),
        }));
        commitCues(generatedCues);
        toast({ message: `Transcribed ${generatedCues.length} caption cues.`, tone: 'success' });
      } else {
        toast({ message: 'No speech segments detected in audio.', tone: 'default' });
      }
    } catch (e) {
      toast({
        message: `Transcription failed: ${e instanceof Error ? e.message : String(e)}`,
        tone: 'danger',
      });
    } finally {
      setTranscribing(false);
    }
  };

  const hasAudibleMedia = project.media.some((m) => m.hasAudio);

  return (
    <div className="panelstack">
      <div className="conncard">
        <div className="conncard__row">
          <IconMic size={15} />
          <p className="conncard__title">Speech to Text</p>
          <Tag tone={hasAudibleMedia ? 'outline' : 'warning'}>
            {hasAudibleMedia ? 'Audio detected' : 'No audio'}
          </Tag>
        </div>
        <p className="conncard__note">
          Automatic subtitle generation via configured speech-to-text providers, or manual subtitle authoring.
        </p>
        <div className="conncard__actions">
          <Button
            variant="secondary"
            size="sm"
            disabled={transcribing || !hasAudibleMedia}
            iconLeft={<IconMic size={13} />}
            onClick={handleTranscribe}
          >
            {transcribing ? 'Transcribing…' : 'Transcribe audio'}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            iconLeft={<IconPlus size={13} />}
            onClick={handleAddCue}
          >
            Add cue
          </Button>
        </div>
      </div>

      <div className="panel-blockhead">
        <span className="t-eyebrow">Timeline cues</span>
        <span className="t-meta">{String(cues.length).padStart(2, '0')}</span>
      </div>

      {cues.length === 0 ? (
        <div className="panelvoid">
          <p className="panelvoid__title">No captions yet</p>
          <p className="panelvoid__body">
            Add cues manually at the playhead or generate them automatically from your dialogue.
          </p>
        </div>
      ) : (
        <ul className="cuelist">
          {cues.map((cue, index) => {
            const isCurrent = playhead >= cue.start && playhead <= cue.end;
            return (
              <li key={index} style={{ marginBottom: '6px' }}>
                <div
                  className={`cuerow ${isCurrent ? 'is-active' : ''}`.trim()}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 6px',
                    borderRadius: 'var(--radius-xs)',
                    background: 'var(--ink)',
                    border: isCurrent ? '1px solid var(--line-strong)' : '1px solid var(--line-faint)',
                  }}
                >
                  <span
                    className="t-mono"
                    style={{ fontSize: '10px', color: 'var(--fg-muted)', width: '42px', flexShrink: 0 }}
                  >
                    {formatDuration(cue.start)}
                  </span>
                  <input
                    type="text"
                    value={cue.text}
                    onChange={(e) => handleUpdateText(index, e.target.value)}
                    style={{
                      flex: 1,
                      minWidth: 0,
                      background: 'transparent',
                      border: 'none',
                      color: 'var(--fg)',
                      fontSize: '11px',
                      outline: 'none',
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => handleDeleteCue(index)}
                    aria-label={`Delete cue ${index + 1}`}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--fg-faint)',
                      cursor: 'pointer',
                      padding: '2px',
                      display: 'flex',
                    }}
                  >
                    <IconTrash size={12} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="panelnote">
        Captions sync with the video playback and bake into exported files. Configure fonts and styles in the inspector or full Captions studio.
      </p>

      <Button
        variant="secondary"
        size="sm"
        block
        onClick={onOpenCaptions}
        iconRight={<IconArrowRight size={13} />}
      >
        Open Captions studio
      </Button>

      <button type="button" className="panel-link" onClick={onOpenSettings}>
        Configure transcription provider <IconArrowRight size={11} />
      </button>
    </div>
  );
}
