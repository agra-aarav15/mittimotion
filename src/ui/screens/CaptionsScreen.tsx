/**
 * Captions screen.
 *
 * Edits the real caption clip in the project: cue timing, text and style all
 * commit through the store, so the timeline, the compositor preview and the
 * export all change together. Transcription (generate-from-audio) runs through
 * whatever speech-to-text provider you routed in Settings; without one the
 * button says so instead of inventing words.
 */
import { useMemo, useState } from 'react';
import { ScreenChrome } from '@/ui/shell/ScreenChrome';
import { Button, Field, Select, Slider, Tag, TextInput, Toggle, useToast } from '@/ui/primitives';
import { IconArrowLeft, IconPlus, IconTrash } from '@/ui/icons';
import { useEditorStore } from '@/core/store';
import type { CaptionCue, CaptionPresetId, CaptionStyle } from '@/core/types';
import { DEFAULT_CAPTION_STYLE } from '@/core/types';
import { readSourceBytes, sourceForAsset } from '@/media/source';
import { createTranscriber } from '@/ai/analysis/transcript';
import './screens.css';
import './captionsScreen.css';

export interface CaptionsScreenProps {
  onBackToEditor?: () => void;
  onOpenLibrary?: () => void;
  onOpenSettings?: () => void;
  onCommandPalette?: () => void;
  platformLabel?: string;
}

const PRESETS: CaptionPresetId[] = ['clean', 'bold', 'boxed', 'karaoke', 'minimal'];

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
      // Create the caption clip with the first cue once the user has cues.
      const state = useEditorStore.getState();
      state.applyOps('Add captions', [{ op: 'add_captions', cues: cues.length ? cues : [{ start: 0, end: 2, text: 'New caption' }], style: merged }]);
    }
  };

  const updateCue = (index: number, patch: Partial<CaptionCue>) => {
    const next = cues.map((cue, i) => (i === index ? { ...cue, ...patch } : cue));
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
      if (!audioClip?.mediaId) {
        toast('There is no audio to transcribe. Import media with sound first.');
        return;
      }
      const asset = project.media.find((m) => m.id === audioClip.mediaId);
      if (!asset) {
        toast('The clip references media that is not in the bin anymore.');
        return;
      }
      const transcriber = createTranscriber();
      const audio = await readSourceBytes(sourceForAsset(asset));
      const result = await transcriber({
        audio,
        mimeType: asset.kind === 'audio' ? 'audio/wav' : 'video/mp4',
        filename: asset.fileName,
      });
      const nextCues: CaptionCue[] = result.segments.map((seg) => ({
        start: seg.start,
        end: seg.end,
        text: seg.text,
      }));
      if (captionClip) commitCues(nextCues);
      else useEditorStore.getState().applyOps('Add captions', [{ op: 'add_captions', cues: nextCues, style }]);
      toast({ message: `Transcribed ${nextCues.length} cues.`, tone: 'success' });
    } catch (error) {
      toast({ message: `Transcription failed: ${error instanceof Error ? error.message : String(error)}`, tone: 'danger' });
    } finally {
      setTranscribing(false);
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
                  color: style.color,
                  background: style.background ?? 'transparent',
                  textTransform: style.uppercase ? 'uppercase' : 'none',
                }}
              >
                {activeCue?.text ?? cues[0]?.text ?? 'Caption preview'}
              </span>
            </div>

            <Field label="Preset">
              <Select
                ariaLabel="Caption preset"
                value={style.preset}
                onChange={(v) => commitStyle({ preset: v as CaptionPresetId })}
                options={PRESETS.map((p) => ({ value: p, label: p }))}
              />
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
