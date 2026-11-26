/**
 * Mode 3 — deterministic SVG scene engine.
 *
 * "Deterministic" is asserted on real rasterised bytes through the software
 * `PixelCanvasContext` harness, and the template is exercised through the same
 * `MotionDrawer` -> compositor coordinate contract the preview and export use.
 */
import { describe, expect, it } from 'vitest';
import {
  CUSTOM_COMPONENT_TEMPLATE_ID,
  type MotionComponentHtml,
  type MotionInstance,
} from '../../core/types';
import { countTransparent, hashPixels, PixelCanvasContext, pixelAt } from '../../core/__tests__/pixelCanvas';
import { motionDrawer } from '../drawer';
import { motionRegistry } from '../registry';
import { interpolateSvgTemplate, parseSvg, renderSvgDocument } from '../svgCanvas';
import { hasComponentPayload } from '../templates/custom-component-svg';

const WIDTH = 96;
const HEIGHT = 64;

function component(html: string, extra: Partial<MotionComponentHtml> = {}): MotionComponentHtml {
  return { version: 1, title: 'Test SVG', html, width: WIDTH, height: HEIGHT, ...extra };
}

function instanceOf(payload: MotionComponentHtml, params: Record<string, string | number | boolean> = {}): MotionInstance {
  return {
    templateId: CUSTOM_COMPONENT_TEMPLATE_ID,
    params,
    in: 'easeOut',
    out: 'easeIn',
    componentHtml: payload,
  };
}

function blank(): PixelCanvasContext {
  const ctx = new PixelCanvasContext(WIDTH, HEIGHT);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  return ctx;
}

/** Paint a document exactly the way the template does (top-left design space). */
function paint(payload: MotionComponentHtml, params: Record<string, string | number | boolean> = {}, progress = 1): PixelCanvasContext {
  const ctx = blank();
  renderSvgDocument(ctx as unknown as CanvasRenderingContext2D, payload.html, {
    width: payload.width ?? WIDTH,
    height: payload.height ?? HEIGHT,
    time: progress * 2,
    progress,
    params,
  });
  return ctx;
}

describe('svg templating', () => {
  it('substitutes params, progress and time, and leaves unknown keys visible', () => {
    const out = interpolateSvgTemplate(
      'fill="{{accent}}" opacity="{{progress}}" x="{{t}}" data-unknown="{{nope}}"',
      { params: { accent: '#ff6a1a' }, progress: 0.5, time: 1.25 },
    );
    expect(out).toContain('fill="#ff6a1a"');
    expect(out).toContain('opacity="0.5"');
    expect(out).toContain('x="1.25"');
    expect(out).toContain('{{nope}}');
  });

  it('parses a nested document and keeps element order', () => {
    const root = parseSvg('<svg viewBox="0 0 10 10"><g><rect width="4" height="4"/><circle r="2"/></g></svg>');
    expect(root?.tag).toBe('svg');
    expect(root?.children.map((child) => child.tag)).toEqual(['g']);
    expect(root?.children[0].children.map((child) => child.tag)).toEqual(['rect', 'circle']);
  });

  it('survives malformed markup without throwing', () => {
    expect(() => parseSvg('<svg><rect width="4"')).not.toThrow();
    expect(parseSvg('not markup at all')).toBeNull();
  });
});

describe('SVG rasteriser', () => {
  it('paints a filled rect and leaves the rest untouched', () => {
    const ctx = paint(component('<svg viewBox="0 0 96 64"><rect x="8" y="8" width="40" height="24" fill="#ff6a1a"/></svg>'));
    const inside = pixelAt(ctx, 20, 16);
    const outside = pixelAt(ctx, 80, 56);
    expect(inside.r).toBeGreaterThan(150);
    expect(outside.r).toBeLessThan(20);
  });

  it('honours viewBox scaling so a document authored at another size fits the frame', () => {
    const ctx = paint(
      component('<svg viewBox="0 0 960 640"><rect x="0" y="0" width="960" height="640" fill="#f3ede4"/></svg>', {
        width: 960,
        height: 640,
      }),
    );
    expect(countTransparent(ctx)).toBeLessThan(4);
  });

  it('resolves url(#…) selects onto real gradients', () => {
    const ctx = paint(
      component(
        [
          '<svg viewBox="0 0 96 64">',
          '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="0">',
          '<stop offset="0" stop-color="#ff0000"/><stop offset="1" stop-color="#0000ff"/>',
          '</linearGradient></defs>',
          '<rect x="0" y="0" width="96" height="64" fill="url(#g)"/>',
          '</svg>',
        ].join(''),
      ),
    );
    const left = pixelAt(ctx, 4, 32);
    const right = pixelAt(ctx, 92, 32);
    expect(left.r > left.b).toBe(true);
    expect(right.b > right.r).toBe(true);
  });

  it('paints paths, text and transforms', () => {
    const ctx = paint(
      component(
        [
          '<svg viewBox="0 0 96 64">',
          '<g transform="translate(48 32)">',
          '<path d="M -20 0 L 0 -16 L 20 0 Z" fill="#f3ede4"/>',
          '<text x="0" y="18" text-anchor="middle" font-size="8" fill="#ff6a1a">mm</text>',
          '</g>',
          '</svg>',
        ].join(''),
      ),
    );
    // Geometry and text both change the frame: the bytes must differ from blank,
    // and the triangle must actually cover its centre pixel.
    expect(hashPixels(ctx)).not.toBe(hashPixels(blank()));
    const apex = pixelAt(ctx, 48, 28);
    expect(apex.r).toBeGreaterThan(80);
  });

  it('is deterministic: the same document and time produce identical bytes', () => {
    const payload = component(
      '<svg viewBox="0 0 96 64"><rect width="96" height="64" fill="#0f0e0d"/><circle cx="{{progress}}" cy="32" r="10" fill="#ff6a1a" opacity="{{progress}}"/></svg>',
    );
    const a = paint(payload, {}, 0.75);
    const b = paint(payload, {}, 0.75);
    expect(hashPixels(a)).toBe(hashPixels(b));
  });

  it('animates from the parameters the Inspector exposes', () => {
    const payload = component('<svg viewBox="0 0 96 64"><rect width="96" height="64" fill="{{accent}}"/></svg>');
    const warm = paint(payload, { accent: '#ff6a1a' });
    const cool = paint(payload, { accent: '#1a6aff' });
    expect(hashPixels(warm)).not.toBe(hashPixels(cool));
  });

  it('caps runaway documents instead of hanging the frame', () => {
    const many = Array.from({ length: 200 }, (_, index) => `<rect x="${index % 90}" y="0" width="4" height="4" fill="#ff6a1a"/>`).join('');
    const ctx = paint(component(`<svg viewBox="0 0 96 64">${many}</svg>`), {}, 1);
    expect(hashPixels(ctx)).not.toBe(hashPixels(blank()));
  });
});

describe('custom-component-svg template', () => {
  it('is registered like every other template', () => {
    expect(motionRegistry.has(CUSTOM_COMPONENT_TEMPLATE_ID)).toBe(true);
    expect(motionDrawer.has(CUSTOM_COMPONENT_TEMPLATE_ID)).toBe(true);
  });

  it('reports whether a clip really carries a payload', () => {
    expect(hasComponentPayload(instanceOf(component('<svg viewBox="0 0 10 10"></svg>')))).toBe(true);
    expect(hasComponentPayload(instanceOf(component('   ')))).toBe(false);
    expect(hasComponentPayload(undefined)).toBe(false);
  });

  it('draws through the compositor translate applied by the drawer', () => {
    const ctx = new PixelCanvasContext(WIDTH, HEIGHT);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, WIDTH, HEIGHT);
    // The compositor centres the origin before calling the template.
    ctx.save();
    ctx.translate(WIDTH / 2, HEIGHT / 2);
    // MotionDrawer takes (ctx, instance, localTime, size, duration).
    motionDrawer.draw(
      ctx as unknown as CanvasRenderingContext2D,
      instanceOf(component('<svg viewBox="0 0 96 64"><rect width="96" height="64" fill="#ff6a1a"/></svg>')),
      0.5,
      { width: WIDTH, height: HEIGHT },
      2,
    );
    ctx.restore();
    // A top-left anchored document must fill the frame, not sit off-centre.
    const corner = pixelAt(ctx, 2, 2);
    expect(corner.r).toBeGreaterThan(150);
  });

  it('paints nothing (and does not throw) without a payload', () => {
    const ctx = blank();
    expect(() =>
      motionDrawer.draw(
        ctx as unknown as CanvasRenderingContext2D,
        { templateId: CUSTOM_COMPONENT_TEMPLATE_ID, params: {}, in: 'easeOut', out: 'easeIn' },
        0,
        { width: WIDTH, height: HEIGHT },
        2,
      ),
    ).not.toThrow();
    expect(hashPixels(ctx)).toBe(hashPixels(blank()));
  });
});