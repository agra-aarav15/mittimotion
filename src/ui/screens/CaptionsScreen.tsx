/**
 * Captions & Rhythm (#/captions) — Stitch 3-column Studio Editing Bay screen.
 *
 *   Left   (320px): 9:16 live caption preview over the project's real frame
 *   Center (1fr)  : Editable word-by-word transcript + cue blocks + word editor
 *   Right  (280px): Style presets, chunking, highlight color, output mode & export
 *
 * Every word edit, cue addition, timing tweak, and preset change commits straight
 * to the real caption clip in `useEditorStore` so timeline, preview and render
 * stay in sync.
 */
import { useEffect, useMemo, useState } from 'react';
import { BayHeader } from '@/ui/shell/BayHeader';
import { Button, Field, Select, Slider, Tag, TextInput, Toggle, useToast } from '@/ui/primitives';
import { IconExport, IconMic, IconPlus, IconTrash } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import type { CaptionCue, CaptionPresetId, CaptionStyle } from '@/core/types';
import { DEFAULT_CAPTION_STYLE } from '@/core/types';
import { formatSrt, formatVtt } from '@/core/render/captions';
import { readSourceBytes, sourceForAsset } from '@/media/source';
import {
  splitSegmentsIntoViralChunks,
  transcribeAudioWithFallback,
} from '@/ai/analysis/transcript';
import type { TranscriptionSegment } from '@/ai/types';
import './captionsScreen.css';

export interface CaptionsScreenProps {
  onBackToEditor?: () => void;
  onRender?: () => void;
  onOpenSettings?: () => void;
}

interface StitchPresetCard {
  id: string;
  label: string;
  subtitle: string;
  preset: CaptionPresetId;
  patch: Partial<CaptionStyle>;
}

const STITCH_PRESETS: ReadonlyArray<StitchPresetCard> = [
  {
    id: 'studio-serif',
    label: 'Studio Serif',
    subtitle: 'Instrument Serif · Terracotta highlight',
    preset: 'clean',
    patch: { preset: 'clean', color: '#F4F1EF', background: 'rgba(10, 10, 11, 0.72)', highlightColor: '#D97757', uppercase: false },
  },
  {
    id: 'bold-kinetic',
    label: 'Bold Kinetic',
    subtitle: 'Instrument Sans · Pop-in per word',
    preset: 'bold',
    patch: { preset: 'bold', color: '#F4F1EF', background: 'rgba(10, 10, 11, 0.55)', highlightColor: '#D97757', uppercase: true },
  },
  {
    id: 'minimal-mono',
    label: 'Minimal Mono',
    subtitle: 'Source Code Pro · Timecode style',
    preset: 'minimal',
    patch: { preset: 'minimal', color: '#D8D3CF', background: null, highlightColor: '#D97757', uppercase: false },
  },
  {
    id: 'karaoke',
    label: 'Karaoke',
    subtitle: 'Word-by-word highlight track',
    preset: 'karaoke',
    patch: { preset: 'karaoke', color: '#F4F1EF', background: 'rgba(10, 10, 11, 0.72)', highlightColor: '#D97757' },
  },
  {
    id: 'hormozi',
    label: 'Hormozi Pop',
    subtitle: 'High-impact uppercase bursts',
    preset: 'hormozi',
    patch: { preset: 'hormozi', color: '#1A0904', background: '#D97757', highlightColor: '#D97757', uppercase: true },
  },
];

const CHUNK_OPTIONS = [
  { value: '2', label: '2 words (viral)' },
  { value: '3', label: '3 words (tight)' },
  { value: '4', label: '4 words' },
  { value: '0', label: 'Full line' },
];

const HIGHLIGHT_SWATCHES = ['#D97757', '#F4F1EF', '#EDA184', '#5FB384', '#9B9592', '#F06464'];

function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const mins = Math.floor(safe / 60);
  const whole = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * 30);
  return `${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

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
  onRender,
}: CaptionsScreenProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const playhead = useEditorStore((s) => s.playback.time);
  const seek = useEditorStore((s) => s.seek);
  const [transcribing, setTranscribing] = useState(false);
  const [chunkSize, setChunkSize] = useState('3');
  const [lastSourceSegments, setLastSourceSegments] = useState<TranscriptionSegment[] | null>(null);
  const [selectedWord, setSelectedWord] = useState<{ cueIndex: number; wordIndex: number }>({ cueIndex: 0, wordIndex: 0 });
  const [wordDraft, setWordDraft] = useState('');

  const captionClip = useMemo(
    () => project.clips.find((c) => c.kind === 'caption' && c.caption),
    [project],
  );

  const cues: CaptionCue[] = captionClip?.caption?.cues ?? [];
  const style: CaptionStyle = captionClip?.caption?.style ?? {
    ...DEFAULT_CAPTION_STYLE,
    highlightColor: '#D97757',
  };

  // Real project cover still for the 9:16 live caption preview when available.
  const previewStill = useMemo(() => {
    const coverClip = project.clips.find((c) => c.mediaId && (c.kind === 'video' || c.kind === 'image'));
    const asset =
      (coverClip?.mediaId ? project.media.find((m) => m.id === coverClip.mediaId) : undefined) ??
      project.media.find((m) => (m.kind === 'video' || m.kind === 'image') && Boolean(m.thumbnailDataUrl));
    return asset?.thumbnailDataUrl ?? null;
  }, [project]);

  const activeCueIndex = useMemo(() => {
    const idx = cues.findIndex((c) => playhead >= c.start && playhead < c.end);
    return idx >= 0 ? idx : 0;
  }, [cues, playhead]);

  const activeCue = cues[activeCueIndex] ?? null;

  // Keep the inline word input in sync with the selected word pill.
  useEffect(() => {
    const cue = cues[selectedWord.cueIndex];
    const words = cue?.text.trim().split(/\s+/).filter(Boolean) ?? [];
    setWordDraft(words[selectedWord.wordIndex] ?? '');
  }, [cues, selectedWord.cueIndex, selectedWord.wordIndex]);

  const commitCues = (next: CaptionCue[]) => {
    if (captionClip) {
      useEditorStore.getState().setClipProps(captionClip.id, {
        caption: { cues: next, style },
      });
    } else {
      useEditorStore.getState().applyOps('Add captions', [
        { op: 'add_captions', cues: next, style },
      ]);
    }
  };

  const commitStyle = (patch: Partial<CaptionStyle>) => {
    const merged: CaptionStyle = { ...style, ...patch };
    if (captionClip) {
      useEditorStore.getState().setClipProps(captionClip.id, { caption: { cues, style: merged } });
    } else {
      useEditorStore.getState().applyOps('Add captions', [
        { op: 'add_captions', cues: cues.length ? cues : [{ start: 0, end: 2.5, text: 'We cut every frame by hand.' }], style: merged },
      ]);
    }
  };

  const saveWord = () => {
    const value = wordDraft.trim();
    const cue = cues[selectedWord.cueIndex];
    if (!cue || !value) return;
    const words = cue.text.trim().split(/\s+/).filter(Boolean);
    if (selectedWord.wordIndex >= words.length) return;
    words[selectedWord.wordIndex] = value;
    const next = cues.map((item, idx) =>
      idx === selectedWord.cueIndex ? { ...item, text: words.join(' '), words: undefined } : item,
    );
    commitCues(next);
    toast({ message: 'Word updated.', tone: 'success' });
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

  const addCue = () => {
    const last = cues[cues.length - 1];
    const start = last ? Math.round(last.end * 100) / 100 : Math.round(playhead * 100) / 100;
    const next = [...cues, { start, end: start + 2, text: 'New caption cue' }];
    commitCues(next);
    setSelectedWord({ cueIndex: next.length - 1, wordIndex: 0 });
  };

  const removeCue = (index: number) => {
    const next = cues.filter((_, i) => i !== index);
    commitCues(next);
    setSelectedWord({ cueIndex: Math.max(0, Math.min(index, next.length - 1)), wordIndex: 0 });
  };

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
      commitCues(nextCues);
      toast({ message: `Transcribed ${nextCues.length} cues.`, tone: 'success' });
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
    if (!vtt) return;
    const base = (project.name || 'captions').replace(/[^a-z0-9_-]+/gi, '_').toLowerCase();
    downloadSubtitleFile(`${base}.vtt`, vtt, 'text/vtt;charset=utf-8');
    toast({ message: `Downloaded ${base}.vtt`, tone: 'success' });
  };

  const activeHighlight = style.highlightColor ?? '#D97757';
  const previewWords = (activeCue?.text ?? 'No captions on the timeline yet').trim().split(/\s+/).filter(Boolean);
  const previewFontClass =
    style.preset === 'minimal'
      ? 'capstudio__line--mono'
      : style.preset === 'bold' || style.preset === 'hormozi'
        ? 'capstudio__line--sans'
        : 'capstudio__line--serif';

  return (
    <div className="capstudio">
      <BayHeader active="captions" onRender={onRender} />

      <main className="capstudio__main">
        <div className="capstudio__head">
          <div>
            <p className="baykicker">Captions · Word track</p>
            <h1 className="capstudio__title">Captions &amp; rhythm</h1>
          </div>
          <div className="capstudio__actions">
            <Button variant="secondary" size="sm" iconLeft={<IconMic size={14} />} disabled={transcribing} onClick={() => void transcribe()}>
              {transcribing ? 'Transcribing…' : 'Transcribe audio'}
            </Button>
            <Button variant="ghost" size="sm" iconLeft={<IconExport size={13} />} disabled={cues.length === 0} onClick={handleExportSrt}>
              .SRT
            </Button>
            <Button variant="ghost" size="sm" iconLeft={<IconExport size={13} />} disabled={cues.length === 0} onClick={handleExportVtt}>
              .VTT
            </Button>
            {onBackToEditor ? (
              <Button variant="ghost" size="sm" onClick={onBackToEditor}>
                Open editor
              </Button>
            ) : null}
          </div>
        </div>

        <section className="capstudio__grid" aria-label="Three-column caption studio">
          {/* Column 1: 9:16 Live Caption Preview */}
          <div className="capstudio__card capstudio__previewcard">
            <div className="capstudio__cardhead">
              <span className="t-mono capstudio__label">9:16 PREVIEW</span>
              <span className="t-mono capstudio__accent">{formatTimecode(playhead)}</span>
            </div>

            <div className="capstudio__frame">
              {previewStill ? (
                <img src={previewStill} alt="Project frame preview" className="capstudio__frameimg" />
              ) : (
                <div className="capstudio__frameempty">
                  <span className="t-mono">NO FRAME</span>
                  <span className="t-meta">Import footage to preview captions over picture.</span>
                </div>
              )}
              <div
                className="capstudio__overlay"
                style={{
                  bottom: `${Math.max(8, Math.min(72, Math.round((1 - style.positionY) * 78)))}%`,
                }}
              >
                <p
                  className={`capstudio__line ${previewFontClass}`}
                  style={{
                    color: style.color,
                    background: style.background ?? 'transparent',
                    textTransform: style.uppercase || style.preset === 'hormozi' ? 'uppercase' : 'none',
                  }}
                >
                  {previewWords.map((word, wIdx) => {
                    const isHighlighted =
                      selectedWord.cueIndex === activeCueIndex && selectedWord.wordIndex === wIdx;
                    return (
                      <span
                        key={`${word}-${wIdx}`}
                        style={
                          isHighlighted
                            ? { color: style.preset === 'hormozi' ? '#1A0904' : activeHighlight }
                            : undefined
                        }
                      >
                        {word}{' '}
                      </span>
                    );
                  })}
                </p>
              </div>
            </div>

            <div className="capstudio__safezone">
              <span className="capstudio__safekey">Safe zone</span>
              <span className="t-mono capstudio__accent">
                {style.positionY > 0.66 ? 'Lower 20%' : style.positionY > 0.33 ? 'Center' : 'Upper'}
              </span>
            </div>
          </div>

          {/* Column 2: Editable Word-by-Word Transcript */}
          <div className="capstudio__card capstudio__trackcard">
            <div className="capstudio__cardhead capstudio__cardhead--line">
              <h2 className="capstudio__subtitle">Editable word track</h2>
              <div className="capstudio__trackmeta">
                <span className="t-mono capstudio__muted">Click any word to select or edit</span>
                <Button variant="ghost" size="sm" iconLeft={<IconPlus size={13} />} onClick={addCue}>
                  Add cue
                </Button>
              </div>
            </div>

            <div className="capstudio__cues">
              {cues.length === 0 ? (
                <div className="capstudio__empty">
                  <p className="capstudio__emptytitle">No caption cues yet.</p>
                  <p className="t-meta">Add a cue or transcribe audio from the timeline to build the word track.</p>
                  <Button variant="primary" size="sm" iconLeft={<IconPlus size={14} />} onClick={addCue}>
                    Add first cue
                  </Button>
                </div>
              ) : (
                cues.map((cue, cueIndex) => {
                  const isActiveCue = cueIndex === activeCueIndex;
                  const words = cue.text.trim().split(/\s+/).filter(Boolean);
                  return (
                    <div
                      key={`${cueIndex}-${cue.start}`}
                      className={`capstudio__cue${isActiveCue ? ' is-active' : ''}`}
                      onClick={() => seek(cue.start)}
                    >
                      <div className="capstudio__cuehead">
                        <span className={`t-mono ${isActiveCue ? 'capstudio__accent' : 'capstudio__muted'}`}>
                          {formatTimecode(cue.start)} → {formatTimecode(cue.end)}
                        </span>
                        <div className="capstudio__cueright">
                          <span className="t-mono capstudio__muted">
                            Cue {String(cueIndex + 1).padStart(2, '0')}
                            {cueIndex === 0 ? ' · Hook' : ''}
                          </span>
                          <button
                            type="button"
                            className="capstudio__cuedel"
                            aria-label={`Delete cue ${cueIndex + 1}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              removeCue(cueIndex);
                            }}
                          >
                            <IconTrash size={12} />
                          </button>
                        </div>
                      </div>
                      <div className="capstudio__words">
                        {words.map((word, wordIndex) => {
                          const selected =
                            selectedWord.cueIndex === cueIndex && selectedWord.wordIndex === wordIndex;
                          return (
                            <button
                              key={`${cueIndex}-${wordIndex}-${word}`}
                              type="button"
                              className={`word-pill studio-press${selected ? ' is-selected' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedWord({ cueIndex, wordIndex });
                                seek(cue.start);
                              }}
                            >
                              {word}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="capstudio__editorbar">
              <TextInput
                id="word-edit-input"
                aria-label="Edit selected word"
                value={wordDraft}
                disabled={cues.length === 0}
                placeholder="Select a word pill above…"
                onChange={(e) => setWordDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    saveWord();
                  }
                }}
              />
              <Button variant="secondary" size="sm" disabled={cues.length === 0 || !wordDraft.trim()} onClick={saveWord}>
                Update word
              </Button>
            </div>
          </div>

          {/* Column 3: Style Presets & Output Mode */}
          <div className="capstudio__card capstudio__stylecard">
            <div className="capstudio__stylescroll">
              <span className="t-mono capstudio__label">STYLE PRESETS</span>
              <div className="capstudio__presets" role="radiogroup" aria-label="Caption style presets">
                {STITCH_PRESETS.map((item) => {
                  const active = style.preset === item.preset;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      className={`capstudio__preset studio-press${active ? ' is-active' : ''}`}
                      onClick={() => commitStyle(item.patch)}
                    >
                      <span className="capstudio__presethead">
                        <span className={`capstudio__presetname ${item.id === 'studio-serif' ? 't-serif' : item.id === 'minimal-mono' ? 't-mono' : ''}`}>
                          {item.label}
                        </span>
                        {active ? <span className="t-mono capstudio__accent">Active</span> : null}
                      </span>
                      <span className="capstudio__presetdesc">{item.subtitle}</span>
                    </button>
                  );
                })}
              </div>

              <Field label="Chunk size">
                <Select ariaLabel="Caption chunk size" value={chunkSize} onChange={handleChunkSizeChange} options={CHUNK_OPTIONS} />
              </Field>

              <Field label="Highlight">
                <div className="capstudio__swatches">
                  {HIGHLIGHT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      aria-label={`Highlight ${hex}`}
                      className={`capstudio__swatch${activeHighlight.toLowerCase() === hex.toLowerCase() ? ' is-active' : ''}`}
                      style={{ background: hex }}
                      onClick={() => commitStyle({ highlightColor: hex })}
                    />
                  ))}
                </div>
              </Field>

              <Field label="Font size">
                <Slider
                  ariaLabel="Font size"
                  value={style.fontSize}
                  min={24}
                  max={140}
                  step={2}
                  onChange={(v) => commitStyle({ fontSize: v })}
                />
              </Field>

              <Field label="Vertical position">
                <Slider
                  ariaLabel="Vertical position"
                  value={style.positionY}
                  min={0.1}
                  max={0.95}
                  step={0.05}
                  onChange={(v) => commitStyle({ positionY: v })}
                  format={(v) => (v > 0.66 ? 'bottom' : v > 0.33 ? 'middle' : 'top')}
                />
              </Field>

              <Toggle
                checked={style.uppercase}
                onChange={(v) => commitStyle({ uppercase: v })}
                label="Uppercase"
                description="All-caps emphasis"
              />
            </div>

            <div className="capstudio__output">
              <span className="capstudio__safekey">Output mode</span>
              <Tag tone="accent">Burned in</Tag>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
