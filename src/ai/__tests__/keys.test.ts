import { afterEach, describe, expect, it } from 'vitest';
import { resetAiPlatformForTests, setAiPlatform } from '../platform';
import {
  clearProviderKey,
  getKeyStorageInfo,
  getProviderKey,
  hasProviderKey,
  maskKey,
  providerKeyRef,
  setProviderKey,
  testProviderKey,
  validateApiKey,
} from '../keys';
import { createFakePlatform, jsonResponse, makeProvider } from './testUtils';

afterEach(() => {
  resetAiPlatformForTests();
});

describe('key storage', () => {
  it('stores keys under a secret ref via the platform bridge and reads them back', async () => {
    const fake = createFakePlatform();
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'openrouter', baseUrl: 'https://openrouter.example/api/v1' });

    const saved = await setProviderKey(provider, '  sk-live-abcdef1234567890  ');
    expect(saved.ok).toBe(true);
    expect(saved.masked).toBe('••••7890');
    expect(saved.masked).not.toContain('abcdef');
    expect(providerKeyRef(provider)).toBe('mittimotion.ai.apiKey.openrouter');
    expect(fake.secrets.get('mittimotion.ai.apiKey.openrouter')).toBe('sk-live-abcdef1234567890');
    await expect(getProviderKey(provider)).resolves.toBe('sk-live-abcdef1234567890');
    await expect(hasProviderKey(provider)).resolves.toBe(true);

    await clearProviderKey(provider);
    expect(fake.secrets.size).toBe(0);
    await expect(getProviderKey(provider)).resolves.toBeNull();
  });

  it('validates pasted keys before storing them', async () => {
    const fake = createFakePlatform();
    setAiPlatform(fake.platform);
    const provider = makeProvider({ id: 'p', baseUrl: 'https://example.test/v1' });
    expect(validateApiKey('')).toMatchObject({ ok: false });
    expect(validateApiKey('has a space')).toMatchObject({ ok: false });
    expect(validateApiKey('short')).toMatchObject({ ok: false });
    expect(validateApiKey('valid-key-123456')).toMatchObject({ ok: true, masked: '••••3456' });

    const rejected = await setProviderKey(provider, 'bad key');
    expect(rejected.ok).toBe(false);
    expect(fake.secrets.size).toBe(0);
  });

  it('treats local providers as keyless', async () => {
    const fake = createFakePlatform();
    setAiPlatform(fake.platform);
    const local = makeProvider({ id: 'ollama', baseUrl: 'http://127.0.0.1:11434/v1' });
    await expect(hasProviderKey(local)).resolves.toBe(true);
    await expect(getProviderKey(local)).resolves.toBeNull();
  });

  it('masks keys without ever returning the full value', () => {
    expect(maskKey('')).toBe('');
    expect(maskKey('abc')).toBe('••••');
    expect(maskKey('sk-1234567890')).toBe('••••7890');
  });

  it('reports the key storage source honestly', () => {
    expect(getKeyStorageInfo().source).toBe('web-fallback');
    expect(getKeyStorageInfo().secure).toBe(false);
    expect(getKeyStorageInfo().warning).toBeTruthy();
    setAiPlatform(createFakePlatform().platform);
    expect(getKeyStorageInfo().source).toBe('bridge');
    expect(getKeyStorageInfo().secure).toBe(true);
  });
});

describe('testProviderKey', () => {
  it('tests a stored key through the adapter model list', async () => {
    const fake = createFakePlatform({
      http: async () => jsonResponse({ models: [{ name: 'models/gemini-2.5-flash' }] }),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({
      id: 'gemini',
      adapter: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      models: [],
    });
    await setProviderKey(provider, 'AIzaSy-fake-key-123456');
    const result = await testProviderKey(provider);
    expect(result.ok).toBe(true);
    expect(result.models?.map((model) => model.id)).toContain('gemini-2.5-flash');
    expect(result.detail).not.toContain('AIzaSy-fake-key-123456');
  });

  it('returns a typed failure when no key is stored', async () => {
    setAiPlatform(createFakePlatform().platform);
    const provider = makeProvider({ id: 'gemini', adapter: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' });
    const result = await testProviderKey(provider);
    expect(result.ok).toBe(false);
    expect(result.kind).toBe('auth');
    expect(result.detail).toMatch(/no api key/i);
  });

  it('returns auth failures from the provider as plain results, never throwing', async () => {
    const fake = createFakePlatform({ http: async () => jsonResponse({ error: { message: 'API key not valid' } }, 401) });
    setAiPlatform(fake.platform);
    const provider = makeProvider({
      id: 'gemini',
      adapter: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    });
    await setProviderKey(provider, 'AIzaSy-bad-key-1234567');
    const result = await testProviderKey(provider);
    expect(result.ok).toBe(false);
    expect(result.kind).toBe('auth');
    expect(result.detail).toContain('API key not valid');
  });

  it('tests local providers without a key', async () => {
    const fake = createFakePlatform({
      http: async () => jsonResponse({ data: [{ id: 'llama3.2' }] }),
    });
    setAiPlatform(fake.platform);
    const provider = makeProvider({
      id: 'ollama',
      adapter: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      models: [],
    });
    const result = await testProviderKey(provider);
    expect(result.ok).toBe(true);
    expect(fake.requests[0].headers.Authorization).toBeUndefined();
  });
});
