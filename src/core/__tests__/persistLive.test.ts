/**
 * The live-persist predicate decides when the *current* project may be written
 * to the library. Getting it wrong in either direction hurts: too eager and a
 * clean first launch invents a phantom "Untitled" entry, too shy and an import
 * never reaches the library (the Recent card reads "Empty" and reopening the
 * project loses the clip).
 */
import { describe, expect, it } from 'vitest';
import { persistLiveProject, shouldPersistLiveProject } from '../persistLive';

/** A minimal project shape: the predicate only counts clips and media. */
function fixture(overrides: Partial<{ clips: unknown[]; media: unknown[] }> = {}) {
  return {
    id: 'prj_persist_fixture',
    clips: [] as unknown[],
    media: [] as unknown[],
    ...overrides,
  };
}

describe('shouldPersistLiveProject', () => {
  it('leaves a clean, empty project the library has never seen alone', () => {
    expect(shouldPersistLiveProject(fixture(), false, false)).toBe(false);
  });

  it('persists a project that holds media only', () => {
    expect(shouldPersistLiveProject(fixture({ media: [{ id: 'media-1' }] }), false, false)).toBe(true);
  });

  it('persists a project that holds clips only', () => {
    expect(shouldPersistLiveProject(fixture({ clips: [{ id: 'clip-1' }] }), false, false)).toBe(true);
  });

  it('persists unsaved edits even while the project is empty', () => {
    expect(shouldPersistLiveProject(fixture(), true, false)).toBe(true);
  });

  it('keeps an existing library entry current even when empty and clean', () => {
    expect(shouldPersistLiveProject(fixture(), false, true)).toBe(true);
  });
});

describe('persistLiveProject', () => {
  it('writes nothing, and never throws, for a clean empty project outside the library', () => {
    // The store starts on a clean empty Untitled project and this node test env
    // has no library entry for it, so the predicate is false and nothing is
    // touched — the first-launch guarantee.
    expect(() => persistLiveProject()).not.toThrow();
    expect(persistLiveProject()).toBe(false);
  });
});
