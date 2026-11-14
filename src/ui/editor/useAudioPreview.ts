/**
 * Binds the WebAudio preview engine to the store's playback clock.
 *
 * The clock owns transport time; this hook mirrors it into the audio engine so
 * what the monitor shows is what you hear: play starts the mix at the current
 * time, pause stops it, a seek (scrub or jump) repositions it, and edits to the
 * project re-sync the scheduled clips.
 *
 * Audio is best effort: if decoding fails (no bytes, unsupported codec, browser
 * policy), the visual timeline keeps working and `audioReady` reports false so
 * the UI can say so honestly instead of pretending sound is playing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Project } from '@/core/types';
import { getPlaybackClock } from '@/core/store';
import { createAudioEngine, type WebAudioEngine } from '@/media/audio/engine';

export interface AudioPreview {
  /** true once the engine has scheduled audio for this project */
  audioReady: boolean;
  /** false when the browser blocked the audio context (needs a user gesture) */
  audioBlocked: boolean;
  /** live stereo peak & RMS meter levels during preview playback */
  getMeterLevels?: () => { l: number; r: number; peakL: number; peakR: number; clipped: boolean };
}

export function useAudioPreview(project: Project): AudioPreview {
  const engineRef = useRef<WebAudioEngine | null>(null);
  const [audioReady, setAudioReady] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  const getMeterLevels = useCallback(() => {
    return engineRef.current?.getMeterLevels() ?? { l: 0, r: 0, peakL: 0, peakR: 0, clipped: false };
  }, []);

  // One engine for the life of the editor.
  useEffect(() => {
    const engine = createAudioEngine();
    engineRef.current = engine;
    const clock = getPlaybackClock();

    let wasPlaying = clock.playing;
    let lastTime = clock.time;
    if (wasPlaying) engine.play(clock.time);

    const unsubscribe = clock.subscribe((time, playing) => {
      if (playing && !wasPlaying) {
        engine.play(time);
        setAudioBlocked(false);
      } else if (!playing && wasPlaying) {
        engine.pause();
      } else if (playing && Math.abs(time - lastTime) > 0.2) {
        // Scrubbed or jumped while playing: reposition the mix.
        engine.seek(time);
      }
      wasPlaying = playing;
      lastTime = time;
    });

    return () => {
      unsubscribe();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Re-sync the schedule whenever the project changes (edits, import, auto-cut).
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    let cancelled = false;
    void engine
      .sync(project)
      .then(() => {
        if (cancelled) return;
        const clock = getPlaybackClock();
        setAudioReady(clock.playing);
      })
      .catch(() => {
        if (!cancelled) {
          setAudioReady(false);
          setAudioBlocked(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [project]);

  return { audioReady, audioBlocked, getMeterLevels };
}
