/**
 * Local project library.
 *
 * Projects are plain JSON kept on this machine: localStorage on web, and the
 * same store on desktop for the quick library (native file save stays available
 * for sharing a project as a file). Nothing is uploaded.
 */
import type { Project } from './types';
import { createDefaultProject } from './project';
import { safeParseProject } from './schema';
import { projectDuration } from './project';

const LIBRARY_KEY = 'mittimotion:library:v1';

export interface LibraryEntry {
  id: string;
  name: string;
  updatedAt: number;
  durationSec: number;
  clipCount: number;
  mediaCount: number;
  aspectLabel: string;
  resolution: string;
  fps: number;
}

type Store = Record<string, Project>;

function readStore(): Store {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Store = {};
    for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
      const result = safeParseProject(value);
      if (result.ok) out[id] = result.project;
    }
    return out;
  } catch {
    return {};
  }
}

function writeStore(store: Store): void {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(store));
  } catch {
    // Quota or blocked storage: the library is a convenience, never fatal.
  }
}

export function listProjects(): Project[] {
  return Object.values(readStore()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function listLibraryEntries(): LibraryEntry[] {
  return listProjects().map(toEntry);
}

export function toEntry(project: Project): LibraryEntry {
  const width = project.settings.width;
  const height = project.settings.height;
  return {
    id: project.id,
    name: project.name,
    updatedAt: project.updatedAt,
    durationSec: projectDuration(project),
    clipCount: project.clips.length,
    mediaCount: project.media.length,
    aspectLabel: width === height ? 'Square 1:1' : width > height ? 'Landscape 16:9' : 'Vertical 9:16',
    resolution: `${width} × ${height}`,
    fps: project.settings.fps,
  };
}

export function getProject(id: string): Project | null {
  return readStore()[id] ?? null;
}

export function saveProjectToLibrary(project: Project): void {
  const store = readStore();
  store[project.id] = { ...project, updatedAt: Date.now() };
  writeStore(store);
}

export function deleteProjectFromLibrary(id: string): void {
  const store = readStore();
  delete store[id];
  writeStore(store);
}

export type NewProjectAspect = 'vertical' | 'landscape' | 'square' | 'portrait';

const ASPECT_DIMENSIONS: Record<NewProjectAspect, { width: number; height: number; fps: number }> = {
  vertical: { width: 1080, height: 1920, fps: 30 },
  landscape: { width: 1920, height: 1080, fps: 30 },
  square: { width: 1080, height: 1080, fps: 30 },
  portrait: { width: 1080, height: 1350, fps: 30 },
};

/** Create a blank project with the chosen frame and put it in the library. */
export function createProject(name: string, aspect: NewProjectAspect = 'vertical'): Project {
  const project = createDefaultProject(name);
  const dims = ASPECT_DIMENSIONS[aspect];
  return {
    ...project,
    settings: { ...project.settings, width: dims.width, height: dims.height, fps: dims.fps },
    updatedAt: Date.now(),
  };
}
