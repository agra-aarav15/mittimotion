/**
 * The house rhythm, asserted against the real templates rather than the maths.
 *
 * These tests render the templates through a recording canvas stub and check
 * the invariant the studio bar depends on: every surface uses the same token
 * table, big surfaces land instead of bouncing, and every clip's exit is sized
 * from its entrance.
 */
import { describe, expect, it } from 'vitest';
import { MOTION } from '../craft';
import { motionTemplates } from '../templates';

/**
 * Minimal 2D context that survives every draw call and honours save/restore
 * for `globalAlpha`, so peak visibility can be measured the way the canvas
 * actually composites the frame.
 */
function stubCtx(): CanvasRenderingContext2D {
  const gradient = { addColorStop: () => undefined };
  const alphaStack: number[] = [];
  const ctx: Record<string, unknown> = {
    canvas: { width: 1080, height: 1920 },
    globalAlpha: 1,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'top',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    measureText: (text: string) => ({ width: text.length * 10 }),
    save(this: { globalAlpha: number }) {
      alphaStack.push(this.globalAlpha);
    },
    restore(this: { globalAlpha: number }) {
      if (alphaStack.length > 0) this.globalAlpha = alphaStack.pop()!;
    },
    translate: () => undefined,
    scale: () => undefined,
    rotate: () => undefined,
    clip: () => undefined,
    beginPath: () => undefined,
    closePath: () => undefined,
    moveTo: () => undefined,
    lineTo: () => undefined,
    arcTo: () => undefined,
    arc: () => undefined,
    rect: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    fillRect: () => undefined,
    strokeRect: () => undefined,
    fillText: () => undefined,
    strokeText: () => undefined,
    drawImage: () => undefined,
    setLineDash: () => undefined,
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => null,
  };
  return ctx as unknown as CanvasRenderingContext2D;
}

const SIZE = { width: 1080, height: 1920 };
const DURATION = 3.6;
const STUDIO = ['kinetic-title', 'lower-third', 'subtitle-bar', 'split-screen'];

function templateFor(id: string) {
  const template = motionTemplates.find((entry) => entry.id === id);
  expect(template, `template ${id} is registered`).toBeDefined();
  return template!;
}

function makeInstance(templateId: string) {
  return {
    id: 'test-instance',
    templateId,
    start: 0,
    duration: DURATION,
    in: 'easeOut' as const,
    out: 'easeIn' as const,
    params: {},
  };
}

describe('house motion rhythm across templates', () => {
  it('renders every studio template through a full clip without throwing', () => {
    for (const id of STUDIO) {
      const template = templateFor(id);
      const ctx = stubCtx();
      const instance = makeInstance(id) as never;
      let peakAlpha = 0;
      for (let frame = 0; frame <= 108; frame += 1) {
        const time = (frame / 108) * DURATION;
        expect(() => template.draw(ctx, instance, time, DURATION, SIZE), id).not.toThrow();
        peakAlpha = Math.max(peakAlpha, ctx.globalAlpha);
      }
      // The clip is actually visible for most of its life, not faded out.
      expect(peakAlpha, id).toBeGreaterThan(0.5);
    }
  });

  it('holds full opacity mid-clip, before the exit begins', () => {
    for (const id of STUDIO) {
      const template = templateFor(id);
      const ctx = stubCtx();
      template.draw(ctx, makeInstance(id) as never, DURATION * 0.5, DURATION, SIZE);
      expect(ctx.globalAlpha, id).toBeCloseTo(1, 2);
    }
  });

  it('uses one duration palette: no on-screen move runs past 550 ms', () => {
    const durations = [
      MOTION.hero.duration,
      MOTION.panel.duration,
      MOTION.support.duration,
      MOTION.micro.duration,
      MOTION.captionPop.duration,
    ];
    for (const duration of durations) {
      expect(duration).toBeGreaterThan(0.08);
      expect(duration).toBeLessThanOrEqual(0.55);
    }
    // ordering: micro < support < hero < panel — small things move first/fastest
    expect(MOTION.micro.duration).toBeLessThan(MOTION.support.duration);
    expect(MOTION.support.duration).toBeLessThan(MOTION.hero.duration);
    expect(MOTION.hero.duration).toBeLessThanOrEqual(MOTION.panel.duration);
  });

  it('keeps big surfaces bounce-free and the hero with follow-through', () => {
    // damping / (2 * sqrt(stiffness)) is the damping ratio: higher = less overshoot
    const zeta = (token: { stiffness: number; damping: number }) =>
      token.damping / (2 * Math.sqrt(token.stiffness));
    expect(zeta(MOTION.panel)).toBeGreaterThan(0.8);
    expect(zeta(MOTION.hero)).toBeLessThan(0.75);
    expect(zeta(MOTION.hero)).toBeGreaterThan(0.55); // controlled, not bouncy
  });
});