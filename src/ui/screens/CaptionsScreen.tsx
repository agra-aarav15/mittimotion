/**
 * Captions screen.
 *
 * Edits the real caption clip in the project: cue timing, text and style all
 * commit through the store, so the timeline, the compositor preview and the
 * export all change together. Transcription supports configured cloud STT
 * providers, local Whisper (desktop/HTTP/WASM), or offline acoustic pause
 * segmentation.
 */
import { useMemo, useState } from 'react';
import { ScreenChrome } from '@/ui/shell/ScreenChrome';
import { Button, Field, Select, Slider, Tag, TextInput, Toggle, useToast } from '@/ui/primitives';
import { IconArrowLeft, IconExport, IconPlus, IconTrash } from '@/ui/icons';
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
import './screens.css';
import './captionsScreen.css';

export interface CaptionsScreenProps {
  onBackToEditor?: () => void;
  onOpenLibrary?: () => void;
  onOpenSettings?: () => void;
  onCommandPalette?: () => void;
  platformLabel?: string;
}

const PRESET_OPTIONS: Array<{ value: CaptionPresetId; label: string }> = [
  { value: 'clean', label: 'Clean' },
  { value: 'bold', label: 'Bold' },
  { value: 'boxed', label: 'Boxed' },
  { value: 'karaoke', label: 'Karaoke' },
  { value: 'hormozi', label: 'Hormozi Pop' },
  { value: 'bounce', label: 'Bounce' },
  { value: 'minimal', label: 'Minimal' },
];

const CHUNK_OPTIONS = [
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

export default function CaptionsScreen({
  onBackToEditor,
  onOpenLibrary,
  onOpenSettings,
  onCommandPalette,
  platformLabel = 'local-first',
}: CaptionsScreenProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playback.time);
  const [transcribing, setTranscribing] = useState(false);
  const [chunkSize, setChunkSize] = useState('3');
  const [lastSourceSegments, setLastSourceSegments] = useState<TranscriptionSegment[] | null>(null);

  const captionClip = useMemo(
    () => project.clips.find((c) => c.kind === 'caption' && c.caption),
    [project],
  );

  const cues: CaptionCue[] = captionClip?.caption?.cues ?? [];
  const style: CaptionStyle = captionClip?.caption?.style ?? DEFAULT_CAPTION_STYLE;

  const commitCues = (next: CaptionCue[]) => {
    if (!captionClip) return;
    useEditorStore.getState().setClipProps(captionClip.id, {
      caption: { cues: next, style },
    });
  };

  const commitStyle = (patch: Partial<CaptionStyle>) => {
    const merged = { ...style, ...patch };
    if (captionClip) {
      useEditorStore.getState().setClipProps(captionClip.id, { caption: { cues, style: merged } });
    } else {
      const state = useEditorStore.getState();
      state.applyOps('Add captions', [
        { op: 'add_captions', cues: cues.length ? cues : [{ start: 0, end: 2, text: 'New caption' }], style: merged },
      ]);
    }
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
      if (rechunked.length > 0) commitCues(rechunked);
    }
  };

  const updateCue = (index: number, patch: Partial<CaptionCue>) => {
    const next = cues.map((cue, i) =>
      i === index
        ? {
            ...cue,
            ...patch,
            ...(patch.text !== undefined ? { words: undefined } : {}),
          }
        : cue,
    );
    commitCues(next);
  };

  const removeCue = (index: number) => commitCues(cues.filter((_, i) => i !== index));

  const addCue = () => {
    const last = cues[cues.length - 1];
    const start = last ? last.end : playhead;
    commitCues([...cues, { start, end: start + 2, text: 'New caption' }]);
    if (!captionClip) commitStyle({});
  };

  const activeCue = cues.find((c) => playhead >= c.start && playhead < c.end);

  const transcribe = async () => {
    setTranscribing(true);
    try {
      const audioClip = project.clips.find((c) => c.kind === 'audio' || c.kind === 'video');
      const asset =
        (audioClip?.mediaId
          ? project.media.find((m) => m.id === audioClip.mediaId)
          : undefined) ?? project.media.find((m) => m.hasAudio);
      if (!asset) {
        toast('There is no audio to transcribe. Import media with sound first.');
        return;
      }
      const audio = await readSourceBytes(sourceForAsset(asset));
      const result = await transcribeAudioWithFallback({
        audio,
        mimeType: asset.kind === 'audio' ? 'audio/wav' : 'video/mp4',
        filename: asset.fileName,
      });
      setLastSourceSegments(result.segments);
      const maxWords = Number.parseInt(chunkSize, 10) || 0;
      const nextCues = splitSegmentsIntoViralChunks(result.segments, maxWords);
      if (captionClip) commitCues(nextCues);
      else useEditorStore.getState().applyOps('Add captions', [{ op: 'add_captions', cues: nextCues, style }]);
      const modeNote =
        result.providerId === 'offline-acoustic-vad'
          ? ' (pause-segmented offline — edit text or connect Whisper)'
          : ` via ${result.providerId}`;
      toast({ message: `Transcribed ${nextCues.length} cues${modeNote}.`, tone: 'success' });
    } catch (error) {
      toast({ message: `Transcription failed: ${error instanceof Error ? error.message : String(error)}`, tone: 'danger' });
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

  const activeHighlight = style.highlightColor ?? DEFAULT_HORMOZI_HIGHLIGHT;

  return (
    <ScreenChrome
      active="none"
      onOpenLibrary={onOpenLibrary}
      onOpenSettings={onOpenSettings}
      onCommandPalette={onCommandPalette}
      platformLabel={platformLabel}
    >
      <div className="capscreen">
        <div className="capscreen__head">
          <div>
            <p className="t-eyebrow">Speech to text</p>
            <h1 className="capscreen__title">Captions</h1>
          </div>
          <div className="capscreen__headactions">
            <Button variant="secondary" size="sm" disabled={transcribing} onClick={() => void transcribe()}>
              {transcribing ? 'Transcribing…' : 'Generate from audio'}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={cues.length === 0}
              iconLeft={<IconExport size={14} />}
              onClick={handleExportSrt}
            >
              Download .SRT
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={cues.length === 0}
              iconLeft={<IconExport size={14} />}
              onClick={handleExportVtt}
            >
              Download .VTT
            </Button>
            {onBackToEditor ? (
              <Button variant="ghost" size="sm" iconLeft={<IconArrowLeft size={14} />} onClick={onBackToEditor}>
                Editor
              </Button>
            ) : null}
          </div>
        </div>

        <div className="capscreen__grid">
          <section className="capcard" aria-label="Caption cues">
            <div className="capcard__bar">
              <h2 className="capcard__title">Cues</h2>
              <span className="t-mono capcard__count">{String(cues.length).padStart(2, '0')}</span>
              <Button variant="ghost" size="sm" iconLeft={<IconPlus size={13} />} onClick={addCue}>
                Add cue
              </Button>
            </div>

            {cues.length === 0 ? (
              <p className="t-meta">No cues yet. Add one, or generate them from the audio track.</p>
            ) : (
              <ul className="caplist">
                {cues.map((cue, i) => (
                  <li key={i} className={`caprow ${activeCue === cue ? 'is-active' : ''}`.trim()}>
                    <span className="caprow__index t-mono">{String(i + 1).padStart(2, '0')}</span>
                    <TextInput
                      mono
                      type="number"
                      step="0.1"
                      min="0"
                      value={cue.start}
                      aria-label={`Cue ${i + 1} start`}
                      onChange={(e) => updateCue(i, { start: Number(e.target.value) })}
                    />
                    <TextInput
                      mono
                      type="number"
                      step="0.1"
                      min="0"
                      value={cue.end}
                      aria-label={`Cue ${i + 1} end`}
                      onChange={(e) => updateCue(i, { end: Number(e.target.value) })}
                    />
                    <TextInput
                      className="caprow__text"
                      value={cue.text}
                      aria-label={`Cue ${i + 1} text`}
                      onChange={(e) => updateCue(i, { text: e.target.value })}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      className="is-danger"
                      iconLeft={<IconTrash size={12} />}
                      aria-label={`Delete cue ${i + 1}`}
                      onClick={() => removeCue(i)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="capcard" aria-label="Caption style and preview">
            <h2 className="capcard__title">Style</h2>

            <div className="cappreview" style={{ alignItems: style.positionY > 0.5 ? 'flex-end' : 'flex-start' }}>
              <span
                className="cappreview__text"
                style={{
                  fontSize: `${Math.max(14, style.fontSize / 4)}px`,
                  fontWeight: style.preset === 'hormozi' ? 900 : style.preset === 'bold' || style.preset === 'bounce' ? 800 : 600,
                  color: style.color,
                  background:
                    style.preset === 'hormozi'
                      ? activeHighlight
                      : style.background ?? 'transparent',
                  textTransform: style.uppercase || style.preset === 'hormozi' ? 'uppercase' : 'none',
                  textShadow:
                    style.preset === 'hormozi' || style.preset === 'bounce'
                      ? '0 2px 6px rgba(0,0,0,0.85)'
                      : undefined,
                }}
              >
                {activeCue?.text ?? cues[0]?.text ?? 'Caption preview'}
              </span>
            </div>

            <Field label="Preset">
              <Select
                ariaLabel="Caption preset"
                value={style.preset}
                onChange={(v) => {
                  const preset = v as CaptionPresetId;
                  commitStyle({
                    preset,
                    ...(preset === 'hormozi'
                      ? { uppercase: true, highlightColor: style.highlightColor ?? DEFAULT_HORMOZI_HIGHLIGHT }
                      : preset === 'bounce'
                        ? { highlightColor: style.highlightColor ?? DEFAULT_HORMOZI_HIGHLIGHT }
                        : {}),
                  });
                }}
                options={PRESET_OPTIONS}
              />
            </Field>

            <Field label="Chunk size">
              <Select
                ariaLabel="Caption chunk size"
                value={chunkSize}
                onChange={handleChunkSizeChange}
                options={CHUNK_OPTIONS}
              />
            </Field>

            <Field label="Highlight color">
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                {HIGHLIGHT_SWATCHES.map((hex) => {
                  const selected = activeHighlight.toLowerCase() === hex.toLowerCase();
                  return (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Highlight ${hex}`}
                      onClick={() => commitStyle({ highlightColor: hex })}
                      style={{
                        width: '22px',
                        height: '22px',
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
                    width: '28px',
                    height: '24px',
                    padding: 0,
                    border: '1px solid var(--line)',
                    borderRadius: '4px',
                    background: 'transparent',
                    cursor: 'pointer',
                  }}
                />
              </div>
            </Field>

            <Field label="Font size">
              <Slider
                ariaLabel="Font size"
                value={style.fontSize}
                min={24}
                max={160}
                step={2}
                onChange={(v) => commitStyle({ fontSize: v })}
              />
            </Field>

            <Field label="Vertical position">
              <Slider
                ariaLabel="Vertical position"
                value={style.positionY}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => commitStyle({ positionY: v })}
                format={(v) => (v > 0.66 ? 'bottom' : v > 0.33 ? 'middle' : 'top')}
              />
            </Field>

            <Toggle
              checked={style.uppercase}
              onChange={(v) => commitStyle({ uppercase: v })}
              label="Uppercase"
              description="Shout the words"
            />

            <div className="capcard__flags">
              <Tag tone={captionClip ? 'success' : 'warning'}>{captionClip ? 'on timeline' : 'not created yet'}</Tag>
            </div>
          </section>
        </div>
      </div>
    </ScreenChrome>
  );
}
