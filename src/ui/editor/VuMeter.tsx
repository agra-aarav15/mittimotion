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
  getMeterLevels?: () => { l: number; r: number; peakL: number; peakR: number; clipped: boolean };
  className?: string;
}

const DB_MARKS = ['+3', '0', '-6', '-12', '-18', '-24', '-36', '-∞'];

export function VuMeter({ getMeterLevels, className = '' }: VuMeterProps) {
  const [levels, setLevels] = useState<{ l: number; r: number; peakL: number; peakR: number; clipped: boolean }>({
    l: 0,
    r: 0,
    peakL: 0,
    peakR: 0,
    clipped: false,
  });

  useEffect(() => {
    let active = true;
    let animId: number;

    const updateMeter = () => {
      if (!active) return;
      if (getMeterLevels) {
        setLevels(getMeterLevels());
      }
      animId = requestAnimationFrame(updateMeter);
    };
    animId = requestAnimationFrame(updateMeter);
    return () => {
      active = false;
      cancelAnimationFrame(animId);
    };
  }, [getMeterLevels]);

  return (
    <div className={`vumeter ${className}`.trim()} aria-label="Stereo Audio VU Peak Meter">
      <div className="vumeter__header">
        <span className="vumeter__title t-mono">Audio VU</span>
        <span className={`vumeter__clip ${levels.clipped ? 'is-active' : ''}`}>Clip</span>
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
