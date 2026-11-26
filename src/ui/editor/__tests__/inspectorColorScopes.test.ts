import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { ToastProvider } from '@/ui/primitives';
import { createClip } from '@/core/project';
import type { Clip, EffectInstance } from '@/core/types';
import {
  Inspector,
  appendEffectToStack,
  drawVideoScope,
  formatLumaOffset,
  motionParamSchema,
  moveEffectAt,
  removeEffectAt,
  toggleEffectAt,
  tripleToLumaOffset,
  updateEffectAmountAt,
  updateEffectParamAt,
  wheelAndLumaToTriple,
} from '../Inspector';
import { tripleToWheel } from '../inspectorMath';
import {
  BUILTIN_LUTS,
  listAvailableLuts,
  parseCubeLut,
  registerCustomLut,
  unregisterCustomLut,
} from '@/core/render/lut';
import { computeVideoScopes } from '@/core/render/scopes';
import {
  DEFAULT_THEME,
  STUDIO_THEMES,
  isStudioThemeId,
  readStoredTheme,
} from '@/design/themes';
import { SettingsPanel, buildMcpClientConfig } from '@/ui/screens/SettingsScreen';

function clipFixture(overrides: Partial<Clip> = {}): Clip {
  return {
    ...createClip({
      id: 'clip-color-1',
      trackId: 'video',
      kind: 'video',
      mediaId: 'media-1',
      start: 0,
      duration: 5,
    }),
    ...overrides,
  };
}

function makeMockCtx() {
  const calls: string[] = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'start',
    globalAlpha: 1,
    clearRect: () => calls.push('clearRect'),
    fillRect: () => calls.push('fillRect'),
    beginPath: () => calls.push('beginPath'),
    moveTo: () => calls.push('moveTo'),
    lineTo: () => calls.push('lineTo'),
    closePath: () => calls.push('closePath'),
    stroke: () => calls.push('stroke'),
    fill: () => calls.push('fill'),
    fillText: () => calls.push('fillText'),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
}

describe('Color Wheel + Master Luminance helpers', () => {
  it('extracts and combines master luminance orthogonally to hue/saturation', () => {
    expect(tripleToLumaOffset({ r: 1, g: 1, b: 1 })).toBe(0);
    expect(tripleToLumaOffset({ r: 1.25, g: 1.25, b: 1.25 })).toBeCloseTo(0.25, 4);
    expect(tripleToLumaOffset({ r: 0.7, g: 0.7, b: 0.7 })).toBeCloseTo(-0.3, 4);

    const pos = { cx: 0.78, cy: 0.32 };
    const combined = wheelAndLumaToTriple(pos, 0.22);
    expect(tripleToLumaOffset(combined)).toBeCloseTo(0.22, 3);
    const recoveredPos = tripleToWheel(combined);
    expect(recoveredPos.cx).toBeCloseTo(pos.cx, 3);
    expect(recoveredPos.cy).toBeCloseTo(pos.cy, 3);
  });

  it('formats signed luminance offset cleanly', () => {
    expect(formatLumaOffset(0)).toBe('0.00');
    expect(formatLumaOffset(0.18)).toBe('+0.18');
    expect(formatLumaOffset(-0.25)).toBe('-0.25');
  });
});

describe('Effect stack controls', () => {
  const baseStack: EffectInstance[] = [
    { id: 'fx-1', effectId: 'blur', enabled: true, amount: 0.5, params: { radius: 8 } },
    { id: 'fx-2', effectId: 'grain', enabled: true, amount: 0.35, params: { size: 1 } },
  ];

  it('toggles, reorders, updates, appends, and removes effects cleanly', () => {
    const toggled = toggleEffectAt(baseStack, 0);
    expect(toggled[0].enabled).toBe(false);
    expect(toggled[1].enabled).toBe(true);

    const movedDown = moveEffectAt(baseStack, 0, 1);
    expect(movedDown.map((e) => e.id)).toEqual(['fx-2', 'fx-1']);
    expect(moveEffectAt(baseStack, 0, -1)).toBe(baseStack);

    const updatedAmt = updateEffectAmountAt(baseStack, 1, 1.5);
    expect(updatedAmt[1].amount).toBe(1);

    const updatedParam = updateEffectParamAt(baseStack, 0, 'radius', 20);
    expect(updatedParam[0].params?.radius).toBe(20);

    const appended = appendEffectToStack(baseStack, 'vignette');
    expect(appended).toHaveLength(3);
    expect(appended[2].effectId).toBe('vignette');

    const removed = removeEffectAt(baseStack, 0);
    expect(removed).toHaveLength(1);
    expect(removed[0].id).toBe('fx-2');
  });

  it('renders the effect stack in Inspector when effects are present', () => {
    const html = renderToString(
      createElement(
        ToastProvider,
        null,
        createElement(Inspector, {
          clip: clipFixture({ effects: baseStack }),
          playhead: 1,
          fps: 30,
        }),
      ),
    );
    expect(html).toContain('Effect stack');
    expect(html).toContain('Soft Blur');
    expect(html).toContain('Film Grain');
    expect(html).toContain('Move Soft Blur down');
    expect(html).toContain('Remove Film Grain');
  });
});

describe('Motion Clip Inspector (including Mode 3 componentHtml)', () => {
  it('extracts paramSchema from componentHtml and renders Code Studio link', () => {
    const motionClip = clipFixture({
      kind: 'motion',
      trackId: 'overlay',
      motion: {
        templateId: 'custom-component-svg',
        params: { headline: 'Signal Check', accent: '#ff6a1a' },
        in: 'easeOut',
        out: 'easeIn',
        componentHtml: {
          version: 1,
          title: 'HUD Card',
          html: '<div>{{headline}}</div>',
          paramSchema: [
            { key: 'headline', label: 'Headline', type: 'text', default: 'Title' },
            { key: 'accent', label: 'Accent', type: 'color', default: '#ff6a1a' },
          ],
        },
      },
    });

    const schema = motionParamSchema(motionClip);
    expect(schema).toHaveLength(2);
    expect(schema[0].key).toBe('headline');

    const html = renderToString(
      createElement(
        ToastProvider,
        null,
        createElement(Inspector, {
          clip: motionClip,
          playhead: 1,
          fps: 30,
          onOpenCodeStudio: () => {},
        }),
      ),
    );
    expect(html).toContain('SVG Component');
    expect(html).toContain('Headline');
    expect(html).toContain('Edit in Code Studio');
    expect(html).toContain('Entrance easing');
    expect(html).toContain('Exit easing');
  });
});

describe('Video Scopes & 3D .cube LUTs', () => {
  it('computes and draws histogram, RGB parade, and luma waveform scopes', () => {
    const w = 16;
    const h = 16;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        rgba[i] = Math.round((x / (w - 1)) * 255);
        rgba[i + 1] = Math.round((y / (h - 1)) * 255);
        rgba[i + 2] = 128;
        rgba[i + 3] = 255;
      }
    }

    const scopes = computeVideoScopes(rgba, w, h, { columns: 16, buckets: 16 });
    expect(scopes.sampleCount).toBe(w * h);
    expect(scopes.histogramR).toHaveLength(256);
    expect(scopes.lumaWaveform).toHaveLength(16 * 16);

    for (const mode of ['histogram', 'parade', 'waveform'] as const) {
      const { ctx, calls } = makeMockCtx();
      drawVideoScope(ctx, 268, 112, scopes, mode);
      expect(calls.length).toBeGreaterThan(5);
    }

    const empty = makeMockCtx();
    drawVideoScope(empty.ctx, 268, 112, null, 'histogram');
    expect(empty.calls).toContain('fillText');
  });

  it('exposes the 6 built-in cinema LUTs and parses/registers custom .cube LUTs', () => {
    expect(BUILTIN_LUTS.map((l) => l.id)).toEqual([
      'kodak-2383',
      'fuji-eterna',
      'obsidian-warm',
      'teal-amber',
      'bleach-bypass',
      'noir-silver',
    ]);

    const cube = [
      'TITLE "Test Warm"',
      'LUT_3D_SIZE 2',
      '0 0 0',
      '1 0 0',
      '0 1 0',
      '1 1 0',
      '0 0 1',
      '1 0 1',
      '0 1 1',
      '1 1 1',
    ].join('\n');
    const parsed = parseCubeLut(cube);
    expect(parsed.size).toBe(2);
    expect(parsed.title).toBe('Test Warm');

    const customId = 'custom-test-warm-unit';
    registerCustomLut(customId, 'Test Warm', parsed);
    expect(listAvailableLuts().some((l) => l.id === customId)).toBe(true);
    unregisterCustomLut(customId);
  });
});

describe('Studio Themes & Settings MCP config', () => {
  it('defines the 3 Studio themes and defaults safely outside DOM', () => {
    expect(STUDIO_THEMES.map((t) => t.id)).toEqual(['obsidian', 'davinci-slate', 'warm-ink']);
    expect(isStudioThemeId('obsidian')).toBe(true);
    expect(isStudioThemeId('davinci-slate')).toBe(true);
    expect(isStudioThemeId('warm-ink')).toBe(true);
    expect(isStudioThemeId('purple-neon')).toBe(false);
    expect(readStoredTheme()).toBe(DEFAULT_THEME);
  });

  it('builds Claude Code, Codex, and Antigravity MCP configurations', () => {
    const status = {
      running: true,
      url: 'http://127.0.0.1:47821/mcp',
      host: '127.0.0.1',
      port: 47821,
      tokenRequired: true,
      token: 'secret-token',
      tools: ['mittimotion_get_project'],
    };

    const claude = JSON.parse(buildMcpClientConfig('claude-code', status));
    expect(claude.mcpServers.mittimotion.type).toBe('http');
    expect(claude.mcpServers.mittimotion.url).toBe('http://127.0.0.1:47821/mcp');
    expect(claude.mcpServers.mittimotion.headers.Authorization).toBe('Bearer secret-token');

    const codex = buildMcpClientConfig('codex', status);
    expect(codex).toContain('[mcp_servers.mittimotion]');
    expect(codex).toContain('url = "http://127.0.0.1:47821/mcp"');

    const antigravity = JSON.parse(buildMcpClientConfig('antigravity', status));
    expect(antigravity.mcpServers.mittimotion.serverUrl).toBe('http://127.0.0.1:47821/mcp');
  });

  it('renders Studio theme switcher and MCP Server copy actions in SettingsPanel', () => {
    const html = renderToString(
      createElement(ToastProvider, null, createElement(SettingsPanel, { layout: 'screen' })),
    );
    expect(html).toContain('Warm Obsidian');
    expect(html).toContain('DaVinci Slate');
    expect(html).toContain('Warm Ink');
    expect(html).toContain('MCP Server');
    expect(html).toContain('Copy Claude Code Config');
    expect(html).toContain('Copy Codex Config');
    expect(html).toContain('Copy Antigravity Config');
  });
});
