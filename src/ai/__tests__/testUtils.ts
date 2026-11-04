/**
 * Shared test fixtures for the AI layer. Nothing here touches the network:
 * platform bridges, provider adapters and fetch are all fakes.
 */
import { vi } from 'vitest';
import type { HttpRequestSpec, HttpResponse } from '../../platform/types';
import type {
  AiPlatform,
  AiPlatformFormRequest,
} from '../platform';
import type {
  ChatChunk,
  ChatMessage,
  ChatRequest,
  ModelInfo,
  PlanContext,
  ProviderAdapter,
  ProviderAdapterId,
  ProviderConfig,
  ProviderStore,
} from '../types';
import type { Project } from '../../core/types';
import { DEFAULT_CLIP, DEFAULT_SETTINGS, DEFAULT_TRACKS } from '../../core/types';
import type { MotionRegistry, MotionTemplate } from '../../motion/types';
import { createProviderConfig, modelInfoFromId } from '../catalog';
import { keyRefFor } from '../secretRefs';
import type { PromptMotionTemplate } from '../prompt';

// ---------------------------------------------------------------------------
// Fake platform bridge
// ---------------------------------------------------------------------------

export interface FakePlatform {
  platform: AiPlatform;
  secrets: Map<string, string>;
  preferences: Map<string, string>;
  requests: HttpRequestSpec[];
  forms: AiPlatformFormRequest[];
}

export function createFakePlatform(overrides: Partial<AiPlatform> = {}): FakePlatform {
  const secrets = new Map<string, string>();
  const preferences = new Map<string, string>();
  const requests: HttpRequestSpec[] = [];
  const forms: AiPlatformFormRequest[] = [];
  const platform: AiPlatform = {
    info: { os: 'web', isDesktop: false, isMobile: false },
    http: async (request) => {
      requests.push(request);
      return jsonResponse({ error: { message: 'not configured' } }, 500);
    },
    getSecret: async (ref) => secrets.get(ref) ?? null,
    setSecret: async (ref, value) => {
      secrets.set(ref, value);
    },
    deleteSecret: async (ref) => {
      secrets.delete(ref);
    },
    getPreference: async (key) => preferences.get(key) ?? null,
    setPreference: async (key, value) => {
      preferences.set(key, value);
    },
    ...overrides,
  };
  // If the override includes http, still record requests.
  if (overrides.http) {
    platform.http = async (request) => {
      requests.push(request);
      return overrides.http!(request);
    };
  }
  if (overrides.httpForm) {
    platform.httpForm = async (request) => {
      forms.push(request);
      return overrides.httpForm!(request);
    };
  }
  return { platform, secrets, preferences, requests, forms };
}

// ---------------------------------------------------------------------------
// HTTP response builders
// ---------------------------------------------------------------------------

export function jsonResponse(body: unknown, status = 200): HttpResponse {
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { 'content-type': 'application/json' },
    text: typeof body === 'string' ? body : JSON.stringify(body),
  };
}

export function textResponse(text: string, status = 200, contentType = 'text/event-stream'): HttpResponse {
  return { status, ok: status >= 200 && status < 300, headers: { 'content-type': contentType }, text };
}

/** Build an SSE body from JSON-able payloads (or raw strings). */
export function sseBody(payloads: (unknown | '[DONE]')[], eventName?: string): string {
  const parts: string[] = [];
  for (const payload of payloads) {
    if (eventName) parts.push(`event: ${eventName}`);
    parts.push(`data: ${payload === '[DONE]' ? '[DONE]' : JSON.stringify(payload)}`, '');
  }
  return parts.join('\n') + '\n';
}

export function sseResponse(payloads: (unknown | '[DONE]')[], eventName?: string): HttpResponse {
  return textResponse(sseBody(payloads, eventName));
}

/** Mock global fetch with a handler; returns a restore function. */
export function stubFetch(handler: (url: string, init?: RequestInit) => Promise<Response>): () => void {
  const spy = vi.fn(handler);
  vi.stubGlobal('fetch', spy);
  return () => {
    vi.unstubAllGlobals();
  };
}

export function responseFromSseBody(body: string, status = 200): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // Deliver in awkward slices to exercise the incremental parser.
      const bytes = encoder.encode(body);
      for (let offset = 0; offset < bytes.length; offset += 7) {
        controller.enqueue(bytes.slice(offset, offset + 7));
      }
      controller.close();
    },
  });
  return new Response(stream, { status, headers: { 'content-type': 'text/event-stream' } });
}

export function jsonBodyResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

// ---------------------------------------------------------------------------
// Fake provider adapter
// ---------------------------------------------------------------------------

export interface FakeAdapterCall {
  request: ChatRequest;
  key: string;
}

export interface FakeAdapterOptions {
  /** one text response per call index (last one repeats) */
  responses?: string[];
  /** explicit chunk scripts per call index */
  chunks?: ChatChunk[][];
  /** return an error to make a call fail */
  failWith?: (callIndex: number) => Error | null;
  listModels?: ModelInfo[];
  testKeyResult?: { ok: boolean; detail: string; models?: ModelInfo[] };
}

export interface FakeAdapter extends ProviderAdapter {
  calls: FakeAdapterCall[];
}

export function createFakeAdapter(id: ProviderAdapterId = 'openai-compatible', options: FakeAdapterOptions = {}): FakeAdapter {
  const calls: FakeAdapterCall[] = [];
  let callIndex = 0;
  const adapter: FakeAdapter = {
    id,
    calls,
    async *chat(request: ChatRequest, key: string): AsyncIterable<ChatChunk> {
      const index = callIndex;
      callIndex += 1;
      calls.push({ request, key });
      const failure = options.failWith?.(index);
      if (failure) throw failure;
      if (options.chunks && options.chunks[index]) {
        for (const chunk of options.chunks[index]) yield chunk;
        return;
      }
      const scripted = options.responses?.[Math.min(index, (options.responses?.length ?? 1) - 1)];
      if (scripted !== undefined) yield { type: 'text', text: scripted };
      yield { type: 'done', usage: { inputTokens: 100, outputTokens: 50 } };
    },
    async listModels() {
      return options.listModels ?? [];
    },
    async testKey() {
      return options.testKeyResult ?? { ok: true, detail: 'ok', models: options.listModels ?? [] };
    },
  };
  return adapter;
}

// ---------------------------------------------------------------------------
// Provider / project / context fixtures
// ---------------------------------------------------------------------------

export function makeModel(modelId = 'test-model', capabilities: Partial<ModelInfo['capabilities']> = {}): ModelInfo {
  return modelInfoFromId(modelId, {
    capabilities: { json: true, vision: true, context: 100_000, maxOutput: 8_192, ...capabilities },
  });
}

export interface MakeProviderOptions extends Partial<ProviderConfig> {
  modelIds?: string[];
}

export function makeProvider(overrides: MakeProviderOptions = {}): ProviderConfig {
  const id = overrides.id ?? 'test-provider';
  const modelIds = overrides.modelIds ?? ['test-model'];
  const models = overrides.models ?? modelIds.map((modelId) => makeModel(modelId));
  const base = createProviderConfig('openrouter', { id, order: overrides.order ?? 0 });
  return {
    ...base,
    ...overrides,
    id,
    label: overrides.label ?? id,
    apiKeyRef: overrides.apiKeyRef ?? keyRefFor(id),
    models,
    taskRouting: overrides.taskRouting ?? { planner: modelIds[0], fast: modelIds[0], vision: modelIds[0] },
    order: overrides.order ?? 0,
    enabled: overrides.enabled ?? true,
  };
}

export function fakeStore(providers: ProviderConfig[]): Pick<ProviderStore, 'ordered' | 'get'> {
  return {
    ordered: () => [...providers].filter((provider) => provider.enabled).sort((a, b) => a.order - b.order),
    get: (id: string) => providers.find((provider) => provider.id === id),
  };
}

export function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    schemaVersion: 2,
    id: 'project-1',
    name: 'Test project',
    createdAt: 1,
    updatedAt: 1,
    settings: { ...DEFAULT_SETTINGS },
    tracks: DEFAULT_TRACKS.map((track) => ({ ...track })),
    clips: [
      {
        ...DEFAULT_CLIP,
        id: 'clip-1',
        trackId: 'video',
        kind: 'video',
        mediaId: 'media-1',
        start: 0,
        duration: 5,
        in: 0,
      },
      {
        ...DEFAULT_CLIP,
        id: 'clip-2',
        trackId: 'overlay',
        kind: 'text',
        start: 1,
        duration: 2,
        text: {
          text: 'Hello',
          fontFamily: 'Bricolage Grotesque',
          fontSize: 64,
          fontWeight: 600,
          align: 'center',
          color: '#f2f0ea',
          lineHeight: 1.1,
          letterSpacing: 0,
          background: null,
          padding: 0,
          shadow: false,
          uppercase: false,
        },
      },
    ],
    media: [
      {
        id: 'media-1',
        kind: 'video',
        name: 'Source clip',
        fileName: 'source.mp4',
        duration: 10,
        width: 1920,
        height: 1080,
        hasAudio: true,
        importedAt: 1,
      },
    ],
    markers: [],
    ...overrides,
  };
}

export function makeContext(overrides: Partial<PlanContext> = {}): PlanContext {
  return {
    project: makeProject(),
    prompt: 'Cut this into a tight vertical short',
    mode: 'auto-edit',
    ...overrides,
  };
}

export function makePlanJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    planVersion: 1,
    summary: 'Cut the intro and add a caption',
    ops: [
      {
        op: 'add_clip',
        trackId: 'video',
        kind: 'video',
        mediaId: 'media-1',
        start: 0,
        duration: 3,
        in: 1,
      },
      {
        op: 'add_captions',
        cues: [{ start: 0.2, end: 1.4, text: 'hello there' }],
      },
    ],
    ...overrides,
  });
}

// ---------------------------------------------------------------------------
// Motion registry fixtures
// ---------------------------------------------------------------------------

export function makeMotionTemplates(): MotionTemplate[] {
  const noopDraw: MotionTemplate['draw'] = () => {
    /* drawing is not exercised by AI-layer tests */
  };
  return [
    {
      id: 'lower-third',
      name: 'Lower Third',
      category: 'lower-third',
      description: 'Name and role strip in the lower third.',
      defaultDuration: 3,
      minDuration: 1.5,
      maxDuration: 10,
      params: [
        { key: 'text', label: 'Name', type: 'text', default: 'Your Name' },
        { key: 'subtext', label: 'Role', type: 'text', default: 'Filmmaker' },
        { key: 'position', label: 'Position', type: 'select', default: 'bottom-left', options: ['bottom-left', 'bottom-center', 'top-left'] },
        { key: 'size', label: 'Size', type: 'number', default: 100, min: 50, max: 200 },
      ],
      draw: noopDraw,
    },
    {
      id: 'kinetic-title',
      name: 'Kinetic Title',
      category: 'title',
      description: 'Bold animated title card.',
      defaultDuration: 2.5,
      minDuration: 1,
      maxDuration: 8,
      params: [
        { key: 'text', label: 'Title', type: 'text', default: 'Chapter One' },
        { key: 'size', label: 'Size', type: 'number', default: 120, min: 40, max: 300 },
      ],
      draw: noopDraw,
    },
  ];
}

/** Motion templates shaped for the planner prompt. */
export function makePromptMotionTemplates(): PromptMotionTemplate[] {
  return makeMotionTemplates().map((template) => ({
    id: template.id,
    name: template.name,
    category: template.category,
    description: template.description,
    defaultDuration: template.defaultDuration,
    minDuration: template.minDuration,
    maxDuration: template.maxDuration,
    params: template.params,
  }));
}

/** Minimal MotionRegistry over the fixture templates. */
export function makeMotionRegistry(templates = makeMotionTemplates()): MotionRegistry {
  return {
    list: () => templates,
    get: (id: string) => templates.find((template) => template.id === id),
    has: (id: string) => templates.some((template) => template.id === id),
  };
}

export const FAKE_MESSAGES: ChatMessage[] = [
  { role: 'system', content: 'be useful' },
  { role: 'user', content: 'make it shorter' },
];
