/**
 * Safe-zone guides for the preview.
 *
 * Guides are preview-only overlay lines (the editor passes showGuides: true;
 * export never does). Monochrome hairlines only, per the design direction.
 */
import type { FrameSize } from '../renderer';

const ACTION_SAFE = 0.9; // 90% of the frame
const TITLE_SAFE = 0.8; // 80% of the frame — phone UI safe area

/** Draw action-safe, title-safe rectangles and a subtle centre cross. */
export function drawSafeZones(ctx: CanvasRenderingContext2D, size: FrameSize): void {
  const width = Math.max(0, size.width);
  const height = Math.max(0, size.height);
  if (width <= 0 || height <= 0) return;

  ctx.save();
  ctx.lineWidth = Math.max(1, width / 1080);
  ctx.strokeStyle = 'rgba(242, 240, 234, 0.28)';
  const actionInsetX = (width * (1 - ACTION_SAFE)) / 2;
  const actionInsetY = (height * (1 - ACTION_SAFE)) / 2;
  ctx.strokeRect(actionInsetX, actionInsetY, width - actionInsetX * 2, height - actionInsetY * 2);

  ctx.strokeStyle = 'rgba(242, 240, 234, 0.16)';
  const titleInsetX = (width * (1 - TITLE_SAFE)) / 2;
  const titleInsetY = (height * (1 - TITLE_SAFE)) / 2;
  ctx.strokeRect(titleInsetX, titleInsetY, width - titleInsetX * 2, height - titleInsetY * 2);

  // Centre cross: a short hairline pair, not a full grid.
  const arm = Math.min(width, height) * 0.035;
  ctx.strokeStyle = 'rgba(242, 240, 234, 0.22)';
  ctx.beginPath();
  ctx.moveTo(width / 2 - arm, height / 2);
  ctx.lineTo(width / 2 + arm, height / 2);
  ctx.moveTo(width / 2, height / 2 - arm);
  ctx.lineTo(width / 2, height / 2 + arm);
  ctx.stroke();
  ctx.restore();
}
