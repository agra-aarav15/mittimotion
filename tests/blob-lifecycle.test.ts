/**
 * Contract tests for blob: object-URL lifecycle (docs/WORK-DEEPSEEK.md Task 4/7).
 *
 * Two layers are covered:
 *  - the pure helper (src/core/blobLifecycle.ts): only `blob:` handles are
 *    revoked, each exactly once, with a lazily-probed `URL.revokeObjectURL`;
 *  - the store wiring (src/core/store.ts): switching to a genuinely different
 *    project releases the previous project's unshared handles, while undo/redo
 *    — and same-id reloads — never revoke anything.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { isBlobHandle, revokeMediaBlobUrls } from '@/core/blobLifecycle';
import { resetStore, useEditorStore } from '@/core/store';
import { createDefaultProject } from '@/core/project';
import type { MediaAsset, Project } from '@/core/types';

/** Spy on URL.revokeObjectURL, installing one when the runtime lacks it. */
function spyOnRevoke(): Mock {
  if (typeof URL.revokeObjectURL === 'function') {
    return vi.spyOn(URL, 'revokeObjectURL') as unknown as Mock;
  }
  const stub = vi.fn();
  Object.defineProperty(URL, 'revokeObjectURL', { value: stub, configurable: true, writable: true });
  return stub as unknown as Mock;
}

function revokedHandles(spy: Mock): string[] {
  return spy.mock.calls.map((call) => String(call[0]));
}

function countRevoked(spy: Mock, handle: string): number {
  return revokedHandles(spy).filter((value) => value === handle).length;
}

function mediaAsset(id: string, url?: string): MediaAsset {
  return {
    id,
    kind: 'video',
    name: `clip ${id}`,
    fileName: `${id}.mp4`,
    duration: 3,
    importedAt: 1_700_000_000_000,
    ...(url === undefined ? {} : { url }),
  };
}

function projectWith(id: string, name: string, media: MediaAsset[]): Project {
  return { ...createDefaultProject(name), id, media };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('isBlobHandle', () => {
  it('accepts only strings that start with blob:', () => {
    expect(isBlobHandle('blob:http://localhost/9d1e')).toBe(true);
    expect(isBlobHandle('blob:')).toBe(true);
    expect(isBlobHandle('https://example.test/clip.mp4')).toBe(false);
    expect(isBlobHandle('file:///C:/clip.mp4')).toBe(false);
    expect(isBlobHandle('Blob:http://localhost/1')).toBe(false);
    expect(isBlobHandle(undefined)).toBe(false);
    expect(isBlobHandle(null)).toBe(false);
    expect(isBlobHandle(7)).toBe(false);
  });
});

describe('revokeMediaBlobUrls', () => {
  it('revokes url and platformHandle blob: handles exactly once each', () => {
    const spy = spyOnRevoke();
    const revoked = revokeMediaBlobUrls([
      { url: 'blob:url-1' },
      { platformHandle: 'blob:handle-1' },
      { url: 'blob:shared', platformHandle: 'blob:shared' },
    ]);
    expect(revoked).toBe(3);
    expect(spy).toHaveBeenCalledTimes(3);
    expect(countRevoked(spy, 'blob:url-1')).toBe(1);
    expect(countRevoked(spy, 'blob:handle-1')).toBe(1);
    expect(countRevoked(spy, 'blob:shared')).toBe(1);
  });

  it('ignores undefined, empty and non-blob handles', () => {
    const spy = spyOnRevoke();
    const revoked = revokeMediaBlobUrls([
      {},
      { url: undefined, platformHandle: undefined },
      { url: '' },
      { url: 'https://cdn.test/clip.mp4' },
      { platformHandle: 'file:///C:/clips/clip.mp4' },
      { url: 'asset-key-123' },
      null,
      undefined,
    ]);
    expect(revoked).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('never throws when revokeObjectURL itself throws', () => {
    const spy = spyOnRevoke();
    spy.mockImplementation(() => {
      throw new Error('already revoked');
    });
    expect(() => revokeMediaBlobUrls([{ url: 'blob:boom' }])).not.toThrow();
    expect(countRevoked(spy, 'blob:boom')).toBe(1);
  });

  it('is a no-op when the runtime has no revokeObjectURL', () => {
    const original = URL.revokeObjectURL;
    // Simulate a runtime without the API by replacing it with a non-function.
    Object.defineProperty(URL, 'revokeObjectURL', { value: undefined, configurable: true, writable: true });
    try {
      expect(revokeMediaBlobUrls([{ url: 'blob:none' }])).toBe(0);
    } finally {
      Object.defineProperty(URL, 'revokeObjectURL', { value: original, configurable: true, writable: true });
    }
  });
});

describe('store blob lifecycle', () => {
  it('revokes only the previous project\u2019s unshared handles on loadProject', () => {
    const spy = spyOnRevoke();
    const a1 = mediaAsset('a1', 'blob:a1');
    const a2 = mediaAsset('a2', 'blob:a2');
    resetStore(projectWith('project-a', 'A', [a1, a2]));
    spy.mockClear();

    const sharedWithB = mediaAsset('b1', 'blob:a2');
    const newInB = mediaAsset('b2', 'blob:b2');
    const result = useEditorStore.getState().loadProject(projectWith('project-b', 'B', [sharedWithB, newInB]));

    expect(result.ok).toBe(true);
    expect(useEditorStore.getState().project.id).toBe('project-b');
    expect(countRevoked(spy, 'blob:a1')).toBe(1);
    expect(countRevoked(spy, 'blob:a2')).toBe(0);
    expect(countRevoked(spy, 'blob:b2')).toBe(0);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('keeps every handle alive on a same-id reload', () => {
    const spy = spyOnRevoke();
    resetStore(projectWith('project-same', 'Same', [mediaAsset('m1', 'blob:m1')]));
    spy.mockClear();

    const result = useEditorStore
      .getState()
      .loadProject(projectWith('project-same', 'Same', [mediaAsset('m1', 'blob:m1')]));

    expect(result.ok).toBe(true);
    expect(spy).not.toHaveBeenCalled();
  });

  it('revokes the previous project\u2019s handles on newProject and reset', () => {
    const spy = spyOnRevoke();
    resetStore(projectWith('project-a', 'A', [mediaAsset('a1', 'blob:new-project-a1')]));
    spy.mockClear();
    useEditorStore.getState().newProject('Fresh');
    expect(countRevoked(spy, 'blob:new-project-a1')).toBe(1);

    resetStore(projectWith('project-c', 'C', [mediaAsset('c1', 'blob:reset-c1')]));
    spy.mockClear();
    resetStore(projectWith('project-d', 'D', []));
    expect(countRevoked(spy, 'blob:reset-c1')).toBe(1);
  });

  it('never revokes on addMedia, removeMedia, undo or redo within one project', () => {
    const spy = spyOnRevoke();
    resetStore(projectWith('project-undo', 'Undo', []));
    spy.mockClear();

    const asset = mediaAsset('undo-1', 'blob:undo-1');
    useEditorStore.getState().addMedia(asset);
    expect(spy).not.toHaveBeenCalled();

    expect(useEditorStore.getState().removeMedia('undo-1')).toBe(true);
    expect(spy).not.toHaveBeenCalled();

    expect(useEditorStore.getState().undo()).toBe(true);
    expect(useEditorStore.getState().project.media.map((item) => item.id)).toContain('undo-1');
    expect(spy).not.toHaveBeenCalled();

    expect(useEditorStore.getState().redo()).toBe(true);
    expect(useEditorStore.getState().project.media.map((item) => item.id)).not.toContain('undo-1');
    expect(spy).not.toHaveBeenCalled();
  });

  it('revokeUnusedBlobUrls sweeps handles that history can no longer restore', () => {
    const spy = spyOnRevoke();
    resetStore(projectWith('project-sweep', 'Sweep', []));
    spy.mockClear();

    useEditorStore.getState().addMedia(mediaAsset('sweep-1', 'blob:sweep-1'));
    expect(useEditorStore.getState().removeMedia('sweep-1')).toBe(true);
    expect(spy).not.toHaveBeenCalled();

    const revoked = useEditorStore.getState().revokeUnusedBlobUrls();
    expect(revoked).toBeGreaterThanOrEqual(1);
    expect(countRevoked(spy, 'blob:sweep-1')).toBe(1);
    // Nothing is left to sweep once the orphan is gone.
    expect(useEditorStore.getState().revokeUnusedBlobUrls()).toBe(0);
  });
});
