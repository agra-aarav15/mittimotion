import { describe, expect, it } from 'vitest';
import {
  anticipation,
  captionPop,
  childEnter,
  drawDepthBackdrop,
  drawSoftPlateShadow,
  entranceOffset,
  exitAccelerate,
  exitDurationFor,
  hasBeatSyncedCuts,
  MOTION,
  panelEnter,
  planBeatCuts,
  settleEnter,
  signatureCutIndex,
  springEnter,
  staggerDelay,
  transitionForCut,
  wordRevealStates,
} from '../craft';
class GradientStub {
  stops: Array<[number, string]> = [];
  addColorStop(offset: number, color: string): void {
    this.stops.push([offset, color]);
  }
}

class DepthCtx {
  ops: Array<{ op: string; args: unknown[] }> = [];
  globalAlpha = 1;
  fillStyle: unknown = '#000';
  strokeStyle: unknown = '#000';
  lineWidth = 1;
  save(): void { this.ops.push({ op: 'save', args: [] }); }
  restore(): void { this.ops.push({ op: 'restore', args: [] }); }
  fillRect(...args: unknown[]): void { this.ops.push({ op: 'fillRect', args }); }
  beginPath(): void { this.ops.push({ op: 'beginPath', args: [] }); }
  moveTo(...args: unknown[]): void { this.ops.push({ op: 'moveTo', args }); }
  lineTo(...args: unknown[]): void { this.ops.push({ op: 'lineTo', args }); }
  stroke(): void { this.ops.push({ op: 'stroke', args: [] }); }
  createLinearGradient(): GradientStub { return new GradientStub(); }
  createRadialGradient(): GradientStub { return new GradientStub(); }
  arcTo(...args: unknown[]): void { this.ops.push({ op: 'arcTo', args }); }
  closePath(): void { this.ops.push({ op: 'closePath', args: [] }); }
  fill(): void { this.ops.push({ op: 'fill', args: [] }); }
}

describe('studio motion primitives', () => {
  it('hero spring overshoots past 1 and settles back to 1', () => {
    const samples = [0.25, 0.4, 0.55, 0.8, 1].map((p) => springEnter(p, 0, 1));
    expect(Math.max(...samples)).toBeGreaterThan(1.02);
    expect(samples[samples.length - 1]).toBeCloseTo(1, 3);
    expect(springEnter(0, 0, 0.5)).toBe(0);
  });

  it('keeps the hero overshoot in a deliberate band (5-10%)', () => {
    const peak = Math.max(...Array.from({ length: 201 }, (_, i) => springEnter(i / 200, 0, 1)));
    expect(peak).toBeGreaterThan(1.05);
    expect(peak).toBeLessThan(1.1);
  });

  it('never bounces a big surface: panel overshoot stays under 1%', () => {
    const peak = Math.max(...Array.from({ length: 201 }, (_, i) => panelEnter(i / 200, 0, 1)));
    expect(peak).toBeLessThan(1.01);
    expect(panelEnter(1, 0, 1)).toBe(1);
    // a panel entrance is longer than a support entrance: weight reads as mass
    expect(MOTION.panel.duration).toBeGreaterThan(MOTION.support.duration);
  });

  it('runs every entrance faster than its exit is long (65-75% ratio)', () => {
    expect(MOTION.exitRatio).toBeGreaterThanOrEqual(0.65);
    expect(MOTION.exitRatio).toBeLessThanOrEqual(0.75);
    expect(exitDurationFor(MOTION.panel.duration)).toBeCloseTo(
      MOTION.panel.duration * MOTION.exitRatio,
      6,
    );
    expect(exitDurationFor(0.01)).toBeGreaterThan(0); // clamped, never zero-length
  });

  it('winds up before travelling without ever moving backwards', () => {
    expect(anticipation(0)).toBe(0);
    expect(anticipation(0.45)).toBe(0);
    const dip = Math.min(...Array.from({ length: 100 }, (_, i) => anticipation(i / 100)));
    expect(dip).toBeLessThan(-0.2); // there is a real wind-up
    expect(dip).toBeGreaterThan(-0.75); // but it never swallows the budget
    // The applied offset only ever shrinks toward the target: 0..distance.
    const distance = 40;
    for (let i = 0; i <= 200; i += 1) {
      const p = i / 200;
      const offset = entranceOffset(p, springEnter(p, 0, MOTION.hero.duration), distance);
      expect(offset).toBeGreaterThanOrEqual(-1e-9);
      expect(offset).toBeLessThanOrEqual(distance + 1e-9);
    }
    // start at the full distance, settle exactly on target
    expect(entranceOffset(0, 0, distance)).toBeCloseTo(distance, 6);
    expect(entranceOffset(1, 1, distance)).toBe(0);
  });

  it('staggers children 60-90 ms apart and caps the spread at 500 ms', () => {
    expect(staggerDelay(1, 4, 70) - staggerDelay(0, 4, 70)).toBeCloseTo(0.07, 6);
    expect(staggerDelay(1, 5, 70) - staggerDelay(0, 5, 70)).toBeCloseTo(0.07, 6);
    // no group may spread wider than the 500 ms stagger budget
    expect(staggerDelay(9, 10, 80)).toBeLessThanOrEqual(MOTION.staggerBudget + 1e-9);
    expect(staggerDelay(11, 12, 70)).toBeCloseTo(MOTION.staggerBudget, 6);
    // a late child is still behind the hero
    expect(childEnter(0.1, 2, 4)).toBeLessThan(childEnter(0.1, 0, 4));
    expect(childEnter(1.2, 2, 4)).toBeCloseTo(1, 3);
  });

  it('supports reverse, centre-out and wave stagger patterns', () => {
    const seq = [0, 1, 2, 3, 4].map((i) => staggerDelay(i, 5, 70));
    const rev = [0, 1, 2, 3, 4].map((i) => staggerDelay(i, 5, 70, 'reverse'));
    const centre = [0, 1, 2, 3, 4].map((i) => staggerDelay(i, 5, 70, 'center-out'));
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
    expect(rev[0]).toBeCloseTo(seq[4], 6);
    expect(rev[4]).toBeCloseTo(seq[0], 6);
    // centre-out starts the middle child first
    expect(centre[2]).toBe(0);
    expect(centre[0]).toBeCloseTo(centre[4], 6);
    // wave is deterministic and stays inside the budget
    const wave = [0, 1, 2, 3, 4].map((i) => staggerDelay(i, 5, 70, 'wave'));
    expect(wave).toEqual([0, 1, 2, 3, 4].map((i) => staggerDelay(i, 5, 70, 'wave')));
    expect(Math.max(...wave)).toBeLessThanOrEqual(MOTION.staggerBudget + 1e-9);
  });

  it('exits accelerate out and finish at the clip end', () => {
    expect(exitAccelerate(0.5, 4, 0.3)).toBe(0);
    const early = exitAccelerate(3.82, 4, 0.3);
    const mid = exitAccelerate(3.9, 4, 0.3);
    expect(mid - early).toBeGreaterThan(early);
    expect(exitAccelerate(4, 4, 0.3)).toBeCloseTo(1, 5);
  });

  it('pops a caption word a few percent past 1, then settles', () => {
    expect(captionPop(0)).toBe(0);
    expect(captionPop(MOTION.captionPop.duration)).toBe(0);
    const peak = Math.max(
      ...Array.from({ length: 201 }, (_, i) => captionPop((i / 200) * MOTION.captionPop.duration)),
    );
    // a 4-6% overshoot: visible, never an elastic bounce
    expect(peak).toBeGreaterThan(0.035);
    expect(peak).toBeLessThan(0.06);
    expect(settleEnter(1)).toBe(1);
  });

  it('draws three-depth backdrop layers and a word reveal with active pop', () => {
    const ctx = new DepthCtx();
    drawDepthBackdrop(ctx as unknown as CanvasRenderingContext2D, { width: 640, height: 360 }, {
      progress: 0.4,
      accent: '#ff6a1a',
    });
    // gradient base, radial glow and grid strokes
    expect(ctx.ops.filter((entry) => entry.op === 'fillRect').length).toBeGreaterThanOrEqual(2);
    expect(ctx.ops.some((entry) => entry.op === 'stroke')).toBe(true);

    const states = wordRevealStates(
      [
        { start: 0, text: 'THIS' },
        { start: 0.5, text: 'IS' },
        { start: 1.0, text: 'THE' },
      ],
      0.56,
    );
    expect(states[1].active).toBe(true);
    expect(states[0].active).toBe(false);
    expect(states[0].alpha).toBeLessThan(1);
    expect(states[2].revealed).toBe(false);
    expect(states[2].alpha).toBeLessThan(states[0].alpha);
    expect(states[1].scale).toBeGreaterThan(0.95);
  });

  it('shadows a rounded plate with a rounded path, not a square slab', () => {
    const ctx = new DepthCtx();
    drawSoftPlateShadow(
      ctx as unknown as CanvasRenderingContext2D,
      { x: 40, y: 60, width: 300, height: 180 },
      12,
    );
    // A square fillRect under a rounded card shows four hard corners behind
    // the fill. The plate must be a closed rounded path instead.
    expect(ctx.ops.filter((entry) => entry.op === 'fillRect')).toHaveLength(0);
    expect(ctx.ops.filter((entry) => entry.op === 'arcTo').length).toBeGreaterThanOrEqual(4);
    expect(ctx.ops.some((entry) => entry.op === 'closePath')).toBe(true);
    expect(ctx.ops.some((entry) => entry.op === 'fill')).toBe(true);
  });

  it('plans scene cuts on real beat onsets, not a fixed grid', () => {
    const beats = [0.58, 1.17, 1.9, 2.54, 3.13];
    const cuts = planBeatCuts(beats, 4, { maxScenes: 3, minSceneDuration: 0.5 });
    expect(cuts).toHaveLength(2);
    for (const cut of cuts) expect(beats).toContain(cut);
    expect(planBeatCuts([], 4)).toEqual([]);
    const project = {
      clips: [
        { start: 0, kind: 'video' },
        { start: cuts[0], kind: 'video' },
        { start: cuts[1], kind: 'video' },
      ],
    } as never;
    expect(hasBeatSyncedCuts(project, beats)).toBe(true);
    expect(hasBeatSyncedCuts({ clips: [{ start: 0, kind: 'video' }, { start: 1.333, kind: 'video' }] } as never, beats)).toBe(
      false,
    );
  });

  it('uses the signature whip-pan on only one cut', () => {
    expect(signatureCutIndex(0)).toBe(-1);
    const transitions = [0, 1, 2].map((index) => transitionForCut(index, 3));
    const signature = transitions.filter((transition) => transition.type !== 'cut');
    expect(signature).toHaveLength(1);
    expect(signature[0].type).toBe('whip-pan-left');
    expect(signature[0].duration).toBeGreaterThan(0.15);
    expect(transitions.filter((transition) => transition.type === 'cut')).toHaveLength(2);
  });
});
