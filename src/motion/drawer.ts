/**
 * Production {@link MotionDrawer}: the compositor's bridge to the motion template
 * registry. Preview and export both draw motion graphics through this, so the
 * preview shows the same graphics the export bakes in.
 *
 * Unknown templates and draw failures are contained per-clip: one broken motion
 * clip must not blank the whole frame.
 */
import type { MotionDrawer } from '../core/renderer';
import { getMotionTemplate, hasMotionTemplate } from './registry';
import type { MotionInstance } from './types';

export function createMotionDrawer(): MotionDrawer {
  return {
    has(templateId: string): boolean {
      return hasMotionTemplate(templateId);
    },

    draw(ctx, instance: MotionInstance, localTime: number, size, duration?: number): void {
      const template = getMotionTemplate(instance.templateId);
      if (!template) return;
      const total = duration && duration > 0 ? duration : template.defaultDuration;
      ctx.save();
      try {
        template.draw(ctx, instance, localTime, total, size);
      } finally {
        ctx.restore();
      }
    },
  };
}

/** Shared stateless drawer, safe for React components to call directly. */
export const motionDrawer: MotionDrawer = createMotionDrawer();
