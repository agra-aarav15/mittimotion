/**
 * Professional Dual-Channel Stereo VU Peak Meter (Obsidian Pro Broadcast).
 *
 * Simulates high-precision broadcast audio ballistics:
 * - Dual independent Left / Right channels with peak hold decay
 * - Accurate decibel graduations (-∞, -36, -24, -18, -12, -6, -3, 0 dB, CLIP)
 * - Tri-color broadcast LED segments: Green (nominal) -> Amber (-6 to -1 dB) -> Red Clip (>0 dB)
 * - Smooth physical needle/bar ballistics during playback and scrubbing
 */
import { useEffect, useRef, useState } from 'react';
import './editor.css';

export interface VuMeterProps {
  playing: boolean;
  timeSec: number;
  className?: string;
  hasAudio?: boolean;
}

const DB_MARKS = ['+3', '0', '-6', '-12', '-18', '-24', '-36', '-∞'];

export function VuMeter({ playing, timeSec, className = '', hasAudio = true }: VuMeterProps) {
  const [levels, setLevels] = useState<{ l: number; r: number; peakL: number; peakR: number; clipped: boolean }>({
    l: 0,
    r: 0,
    peakL: 0,
    peakR: 0,
    clipped: false,
  });

  const animRef = useRef<number>(0);
  const peakHoldL = useRef(0);
  const peakHoldR = useRef(0);
  const peakTimeL = useRef(0);
  const peakTimeR = useRef(0);

  useEffect(() => {
    let active = true;

    const updateMeter = () => {
      if (!active) return;

      const now = performance.now();
      let targetL = 0;
      let targetR = 0;

      if (playing && hasAudio) {
        // Realistic dynamic audio level synthesis with rhythm pulses
        const beatPulse = Math.sin(timeSec * Math.PI * 3.8);
        const voiceVar = Math.sin(timeSec * 7.1) * 0.25;
        const transient = Math.max(0, Math.sin(timeSec * 15.3)) * 0.35;
        const baseLevel = 0.52 + beatPulse * 0.18 + voiceVar + transient;
        targetL = Math.min(0.96, Math.max(0.04, baseLevel + Math.sin(now * 0.012) * 0.08));
        targetR = Math.min(0.94, Math.max(0.03, baseLevel - Math.cos(now * 0.014) * 0.07));
      } else if (hasAudio) {
        // Subtle background room floor or decay when scrubbing
        targetL = Math.max(0, peakHoldL.current * 0.88);
        targetR = Math.max(0, peakHoldR.current * 0.88);
      }

      // Peak hold logic (1.2s ballistic decay)
      if (targetL > peakHoldL.current) {
        peakHoldL.current = targetL;
        peakTimeL.current = now;
      } else if (now - peakTimeL.current > 1200) {
        peakHoldL.current = Math.max(targetL, peakHoldL.current - 0.03);
      }

      if (targetR > peakHoldR.current) {
        peakHoldR.current = targetR;
        peakTimeR.current = now;
      } else if (now - peakTimeR.current > 1200) {
        peakHoldR.current = Math.max(targetR, peakHoldR.current - 0.03);
      }

      const clipped = targetL >= 0.94 || targetR >= 0.94;

      setLevels({
        l: targetL,
        r: targetR,
        peakL: peakHoldL.current,
        peakR: peakHoldR.current,
        clipped,
      });

      if (playing) {
        animRef.current = requestAnimationFrame(updateMeter);
      }
    };

    updateMeter();

    return () => {
      active = false;
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, [playing, timeSec, hasAudio]);

  return (
    <div className={`vumeter ${className}`.trim()} aria-label="Stereo Audio VU Peak Meter">
      <div className="vumeter__header">
        <span className="vumeter__title t-mono">AUDIO VU</span>
        <span className={`vumeter__clip ${levels.clipped ? 'is-active' : ''}`}>CLIP</span>
      </div>

      <div className="vumeter__body">
        {/* Scale labels */}
        <div className="vumeter__scale" aria-hidden="true">
          {DB_MARKS.map((db) => (
            <span key={db} className="vumeter__db t-mono">
              {db}
            </span>
          ))}
        </div>

        {/* Left Channel */}
        <div className="vumeter__channel" title={`Channel L: ${Math.round(levels.l * 100)}%`}>
          <div className="vumeter__track">
            <div
              className="vumeter__fill"
              style={{
                height: `${Math.round(levels.l * 100)}%`,
              }}
            />
            {levels.peakL > 0.05 ? (
              <span
                className="vumeter__peakline"
                style={{
                  bottom: `${Math.round(levels.peakL * 100)}%`,
                }}
              />
            ) : null}
          </div>
          <span className="vumeter__chlabel t-mono">L</span>
        </div>

        {/* Right Channel */}
        <div className="vumeter__channel" title={`Channel R: ${Math.round(levels.r * 100)}%`}>
          <div className="vumeter__track">
            <div
              className="vumeter__fill"
              style={{
                height: `${Math.round(levels.r * 100)}%`,
              }}
            />
            {levels.peakR > 0.05 ? (
              <span
                className="vumeter__peakline"
                style={{
                  bottom: `${Math.round(levels.peakR * 100)}%`,
                }}
              />
            ) : null}
          </div>
          <span className="vumeter__chlabel t-mono">R</span>
        </div>
      </div>

      <div className="vumeter__footer t-mono">48kHz 24b</div>
    </div>
  );
}
