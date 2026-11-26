import { useMemo, useState } from 'react';
import {
  Button,
  Field,
  Select,
  Tag,
  formatDuration,
  useToast,
} from '@/ui/primitives';
import {
  IconArrowRight,
  IconExport,
  IconMic,
  IconPlus,
  IconTrash,
} from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import type { CaptionCue, CaptionPresetId, CaptionStyle } from '@/core/types';
import { DEFAULT_CAPTION_STYLE } from '@/core/types';
import { DEFAULT_HORMOZI_HIGHLIGHT, formatSrt, formatVtt } from '@/core/render/captions';
import { readSourceBytes, sourceForAsset } from '@/media/source';
import {
  splitSegmentsIntoViralChunks,
  transcribeAudioWithFallback,
} from '@/ai/analysis/transcript';
import type { TranscriptionSegment } from '@/ai/types';

export interface CaptionsPanelProps {
  fps: number;
  onOpenCaptions?: () => void;
  onOpenSettings?: () => void;
}

const CAPTION_PRESET_OPTIONS: Array<{ value: CaptionPresetId; label: string }> = [
  { value: 'clean', label: 'Clean' },
  { value: 'bold', label: 'Bold' },
  { value: 'boxed', label: 'Boxed' },
  { value: 'karaoke', label: 'Karaoke' },
  { value: 'hormozi', label: 'Hormozi Pop' },
  { value: 'bounce', label: 'Bounce' },
  { value: 'minimal', label: 'Minimal' },
];

const CHUNK_SIZE_OPTIONS = [
  { value: '2', label: '2 words (Viral)' },
  { value: '3', label: '3 words (Hormozi)' },
  { value: '4', label: '4 words' },
  { value: '0', label: 'Full line' },
];

const HIGHLIGHT_SWATCHES = ['#ff6a1a', '#facc15', '#22d3ee', '#4ade80', '#f472b6', '#ffffff'];

function downloadSubtitleFile(filename: string, contents: string, mime: string) {
  const blob = new Blob([contents], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CaptionsPanel({
  fps: _fps,
  onOpenCaptions,
  onOpenSettings,
}: CaptionsPanelProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playback.time);
  const setClipProps = useEditorStore((s) => s.setClipProps);
  const applyOps = useEditorStore((s) => s.applyOps);
  const [transcribing, setTranscribing] = useState(false);
  const [chunkSize, setChunkSize] = useState('3');
  const [lastSourceSegments, setLastSourceSegments] = useState<TranscriptionSegment[] | null>(null);

  const captionClip = useMemo(
    () => project.clips.find((c) => c.kind === 'caption' && c.caption),
    [project],
  );

  const cues: CaptionCue[] = captionClip?.caption?.cues ?? [];
  const style: CaptionStyle = captionClip?.caption?.style ?? DEFAULT_CAPTION_STYLE;

  const commitCaption = (nextCues: CaptionCue[], nextStyle: CaptionStyle = style) => {
    if (captionClip) {
      setClipProps(captionClip.id, {
        caption: { cues: nextCues, style: nextStyle },
      });
    } else {
      applyOps('Add captions', [
        { op: 'add_captions', cues: nextCues, style: nextStyle },
      ]);
    }
  };

  const commitStyle = (patch: Partial<CaptionStyle>) => {
    const merged: CaptionStyle = { ...style, ...patch };
    commitCaption(
      cues.length > 0 ? cues : [{ start: 0, end: 2, text: 'Sample caption' }],
      merged,
    );
  };

  const handleChunkSizeChange = (value: string) => {
    setChunkSize(value);
    const maxWords = Number.parseInt(value, 10) || 0;
    const sourceSegs: TranscriptionSegment[] =
      lastSourceSegments && lastSourceSegments.length > 0
        ? lastSourceSegments
        : cues.map((c) => ({
            start: c.start,
            end: c.end,
            text: c.text,
            ...(c.words ? { words: c.words } : {}),
          }));
    if (sourceSegs.length > 0 && cues.length > 0) {
      const rechunked = splitSegmentsIntoViralChunks(sourceSegs, maxWords);
      if (rechunked.length > 0) commitCaption(rechunked, style);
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
    commitCaption([...cues, newCue]);
  };

  const handleUpdateText = (index: number, newText: string) => {
    const updated = cues.map((cue, i) =>
      i === index ? { ...cue, text: newText, words: undefined } : cue,
    );
    commitCaption(updated);
  };

  const handleDeleteCue = (index: number) => {
    const updated = cues.filter((_, i) => i !== index);
    commitCaption(updated);
  };

  const handleTranscribe = async () => {
    const audioClip = project.clips.find((c) => c.kind === 'audio' || c.kind === 'video');
    const asset =
      (audioClip?.mediaId
        ? project.media.find((m) => m.id === audioClip.mediaId)
        : undefined) ?? project.media.find((m) => m.hasAudio);

    if (!asset) {
      toast({
        message: 'No audible video or audio asset found to transcribe.',
        tone: 'default',
      });
      return;
    }

    setTranscribing(true);
    try {
      const audioBytes = await readSourceBytes(sourceForAsset(asset));
      const res = await transcribeAudioWithFallback({
        audio: audioBytes,
        mimeType: asset.kind === 'audio' ? 'audio/wav' : 'video/mp4',
        filename: asset.fileName,
      });

      if (res.segments.length > 0) {
        setLastSourceSegments(res.segments);
        const maxWords = Number.parseInt(chunkSize, 10) || 0;
        const generatedCues = splitSegmentsIntoViralChunks(res.segments, maxWords);
        commitCaption(generatedCues, style);
        const modeNote =
          res.providerId === 'offline-acoustic-vad'
            ? ' (pause-segmented offline — edit text or connect Whisper)'
            : ` via ${res.providerId}`;
        toast({
          message: `Generated ${generatedCues.length} caption cues${modeNote}.`,
          tone: 'success',
        });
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

  const handleExportSrt = () => {
    const srt = formatSrt(cues);
    if (!srt) return;
    const base = (project.name || 'captions').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();
    downloadSubtitleFile(`${base}.srt`, srt, 'application/x-subrip;charset=utf-8');
    toast({ message: `Downloaded ${base}.srt`, tone: 'success' });
  };

  const handleExportVtt = () => {
    const vtt = formatVtt(cues);
    const base = (project.name || 'captions').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();
    downloadSubtitleFile(`${base}.vtt`, vtt, 'text/vtt;charset=utf-8');
    toast({ message: `Downloaded ${base}.vtt`, tone: 'success' });
  };

  const hasAudibleMedia = project.media.some((m) => m.hasAudio);
  const activeHighlight = style.highlightColor ?? DEFAULT_HORMOZI_HIGHLIGHT;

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
          Transcribes via configured Whisper/Gemini providers, local Whisper, or offline acoustic speech segmentation.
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

      {/* Style & Viral Chunk Controls */}
      <div className="conncard">
        <div className="panel-blockhead" style={{ paddingTop: 0 }}>
          <span className="t-eyebrow">Caption style & chunks</span>
          <Tag tone="outline">{style.preset}</Tag>
        </div>

        <Field label="Style preset">
          <Select
            ariaLabel="Caption style preset"
            size="sm"
            value={style.preset}
            onChange={(value) => {
              const preset = value as CaptionPresetId;
              commitStyle({
                preset,
                ...(preset === 'hormozi'
                  ? { uppercase: true, highlightColor: style.highlightColor ?? DEFAULT_HORMOZI_HIGHLIGHT }
                  : preset === 'bounce'
                    ? { highlightColor: style.highlightColor ?? DEFAULT_HORMOZI_HIGHLIGHT }
                    : {}),
              });
            }}
            options={CAPTION_PRESET_OPTIONS}
          />
        </Field>

        <Field label="Chunk size">
          <Select
            ariaLabel="Caption chunk size"
            size="sm"
            value={chunkSize}
            onChange={handleChunkSizeChange}
            options={CHUNK_SIZE_OPTIONS}
          />
        </Field>

        <Field label="Highlight color">
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            {HIGHLIGHT_SWATCHES.map((hex) => {
              const selected = activeHighlight.toLowerCase() === hex.toLowerCase();
              return (
                <button
                  key={hex}
                  type="button"
                  aria-label={`Highlight ${hex}`}
                  onClick={() => commitStyle({ highlightColor: hex })}
                  style={{
                    width: '20px',
                    height: '20px',
                    borderRadius: '4px',
                    background: hex,
                    border: selected ? '2px solid var(--fg)' : '1px solid var(--line)',
                    cursor: 'pointer',
                  }}
                />
              );
            })}
            <input
              type="color"
              aria-label="Custom highlight color"
              value={activeHighlight}
              onChange={(e) => commitStyle({ highlightColor: e.target.value })}
              style={{
                width: '26px',
                height: '22px',
                padding: 0,
                border: '1px solid var(--line)',
                borderRadius: '4px',
                background: 'transparent',
                cursor: 'pointer',
              }}
            />
          </div>
        </Field>
      </div>

      {/* Subtitle Export */}
      <div className="conncard">
        <div className="panel-blockhead" style={{ paddingTop: 0 }}>
          <span className="t-eyebrow">Export subtitles</span>
          <span className="t-meta">{cues.length} cues</span>
        </div>
        <div className="conncard__actions">
          <Button
            variant="secondary"
            size="sm"
            disabled={cues.length === 0}
            iconLeft={<IconExport size={13} />}
            onClick={handleExportSrt}
          >
            Download .SRT
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={cues.length === 0}
            iconLeft={<IconExport size={13} />}
            onClick={handleExportVtt}
          >
            Download .VTT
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
        Captions sync with the video playback and bake into exported files. Configure fonts and styles in the full Captions studio.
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
