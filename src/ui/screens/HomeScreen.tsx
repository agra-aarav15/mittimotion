/**
 * Studio Launcher: the one place a project starts.
 *
 * Drop/import real footage or start a blank frame; an optional AI brief rides
 * into the editor as an `ai-director` intent. Below it, the real saved projects —
 * a compositor frame when clips exist, a clean aspect outline when empty. No
 * sample projects, no mock rows, no fabricated thumbnails.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/ui/primitives';
import { shortcutHint } from '@/ui/shell/ScreenChrome';
import { IconFilm, IconImport, IconKey, IconPlus, IconWand } from '@/ui/icons';
import { importRawFiles, pickAndImportMedia, type PickImportResult } from '@/ui/media/pickAndImport';
import { useEditorStore } from '@/core/store';
import { deleteProjectFromLibrary, LIBRARY_UPDATED_EVENT, listProjects } from '@/core/library';
import { AUTOSAVE_KEY } from '@/core/persist';
import { persistLiveProject } from '@/core/persistLive';
import type { MediaAsset, Project } from '@/core/types';
import { BrandMark } from '@/ui/brand/BrandMark';
import '@/design/themes';
import { ProjectCard } from './homeProjectCard';
import './screens.css';
import './HomeScreen.css';

export type LaunchAspect = 'landscape' | 'vertical' | 'square' | 'portrait';

export interface StartProjectOptions {
  aspectId: LaunchAspect;
  prompt?: string;
  /** open the AI Director on the new project even when the brief is empty */
  openAiDirector?: boolean;
}

export interface HomeScreenProps {
  platformLabel?: string;
  /** create + load a project for this frame, then land in the editor */
  onStartProject?: (options: StartProjectOptions) => void;
  onOpenProject?: (projectId: string) => void;
  /** legacy blank-project entry point, kept for standalone mounts */
  onCreateProject?: (aspectId: string) => void;
  onOpenSettings?: () => void;
  onCommandPalette?: () => void;
  onOpenProjectFile?: () => Promise<void>;
}

const ASPECTS: Array<{ id: LaunchAspect; ratio: string; label: string }> = [
  { id: 'landscape', ratio: '16:9', label: 'Landscape' },
  { id: 'vertical', ratio: '9:16', label: 'Vertical' },
  { id: 'square', ratio: '1:1', label: 'Square' },
  { id: 'portrait', ratio: '4:5', label: 'Portrait' },
];
const PROMPTS = ['30s Beat-Synced Reel', 'Clean Talking-Head · Cut Silences', 'Warm Travel Montage'];

export default function HomeScreen({
  platformLabel = 'local-first',
  onStartProject,
  onOpenProject,
  onCreateProject,
  onOpenSettings,
  onCommandPalette,
  onOpenProjectFile,
}: HomeScreenProps) {
  const { toast } = useToast();
  const launchRef = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState<LaunchAspect>('landscape');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [projects, setProjects] = useState<Project[]>(() => listProjects());
  const refresh = useCallback(() => setProjects(listProjects()), []);
  useEffect(() => refresh(), [refresh]);
  // The launcher is its own scroll container (body stays overflow:hidden for
  // the editor); focus it on mount so the keyboard can scroll it immediately.
  useEffect(() => {
    launchRef.current?.focus({ preventScroll: true });
  }, []);
  // The library is written from several places (import flush, autosave, delete),
  // so follow its event instead of trusting a single snapshot in time.
  useEffect(() => {
    const onLibraryUpdated = () => refresh();
    window.addEventListener(LIBRARY_UPDATED_EVENT, onLibraryUpdated);
    return () => window.removeEventListener(LIBRARY_UPDATED_EVENT, onLibraryUpdated);
  }, [refresh]);

  /** Put imported media on the timeline: V1 for picture, A1 for sound, in order. */
  const placeOnTimeline = useCallback((imported: MediaAsset[]) => {
    useEditorStore.getState().addMedia(imported);
    const track = useEditorStore.getState().project.tracks.find((item) => item.kind === 'video');
    let cursor = 0;
    for (const asset of imported) {
      if (asset.kind === 'audio') {
        useEditorStore.getState().addMediaClip(asset.id);
        continue;
      }
      useEditorStore.getState().addMediaClip(asset.id, cursor, track?.id);
      cursor += asset.kind === 'image' ? 5 : Math.max(0.2, asset.duration || 1);
    }
  }, []);

  /** Create the project for the chosen frame, then commit the media into it. */
  const beginProject = useCallback(
    (result: PickImportResult) => {
      for (const failure of result.failed) {
        toast({ message: `${failure.name}: ${failure.message}`, tone: 'danger' });
      }
      // Nothing usable came back: say so and do not create an empty project.
      if (result.imported.length === 0) {
        if (result.failed.length === 0) toast('Nothing was imported — those files are not media.');
        return;
      }
      // A vertical first video is a vertical project: match it automatically.
      const tall = result.imported.some((asset) => asset.kind === 'video' && (asset.height ?? 0) > (asset.width ?? 0));
      const nextAspect: LaunchAspect = tall && aspect === 'landscape' ? 'vertical' : aspect;
      const brief = prompt.trim();
      const options: StartProjectOptions = { aspectId: nextAspect, ...(brief ? { prompt: brief } : {}) };
      const started = Boolean(onStartProject ?? onCreateProject);
      if (onStartProject) onStartProject(options);
      else onCreateProject?.(nextAspect);
      placeOnTimeline(result.imported);
      // Write the freshly imported clip to the library NOW: leaving Home inside
      // the autosave debounce window used to show an "Empty" card and lose it.
      persistLiveProject();
      refresh();
      if (!started) toast({ message: `Imported ${result.imported.length} files into the current project.`, tone: 'success' });
    },
    [aspect, onCreateProject, onStartProject, placeOnTimeline, prompt, refresh, toast],
  );

  const startFiles = useCallback(
    async (pick: () => Promise<PickImportResult>) => {
      if (busy) return;
      setBusy(true);
      try {
        const result = await pick();
        if (!result.cancelled) beginProject(result);
      } finally {
        setBusy(false);
      }
    },
    [beginProject, busy],
  );

  /** Hand the editor a blank project plus the brief: the AI Director opens on it. */
  const startBlank = useCallback(() => {
    const brief = prompt.trim();
    const options: StartProjectOptions = { aspectId: aspect, ...(brief ? { prompt: brief } : {}) };
    if (onStartProject) onStartProject(options);
    else onCreateProject?.(aspect);
  }, [aspect, onCreateProject, onStartProject, prompt]);

  /** Same new project, but the AI Director opens whether or not a brief was typed. */
  const startAiDirector = useCallback(() => {
    if (onStartProject) onStartProject({ aspectId: aspect, prompt: prompt.trim(), openAiDirector: true });
    else onCreateProject?.(aspect);
  }, [aspect, onCreateProject, onStartProject, prompt]);

  /**
   * Deleting the open project must not leave it live behind the launcher: reset
   * the workspace, then drop the entry and its autosave so a relaunch cannot
   * resurrect it.
   */
  const removeProject = useCallback(
    (project: Project) => {
      const store = useEditorStore.getState();
      const wasOpen = store.project.id === project.id;
      if (wasOpen) store.newProject();
      deleteProjectFromLibrary(project.id);
      if (wasOpen) {
        try {
          window.localStorage.removeItem(AUTOSAVE_KEY);
        } catch {
          // Blocked storage: the library entry is gone, which is what counts.
        }
      }
      refresh();
      toast(`Deleted “${project.name}”.`);
    },
    [refresh, toast],
  );

  return (
    <div className="launch" ref={launchRef} tabIndex={-1}>
      <header className="launch__bar">
        <span className="launch__brand">
          <BrandMark size="lg" animated />
          <span className="launch__word">MittiMotion</span>
          <span className="launch__ver">v3</span>
        </span>
        <span className="launch__runtime">{platformLabel}</span>
        <span className="launch__barspacer" />
        {onOpenProjectFile ? (
          <button type="button" className="launch__barbtn" onClick={() => void onOpenProjectFile()}>Open .mitti.json</button>
        ) : null}
        {onOpenSettings ? (
          <button type="button" className="launch__barbtn" onClick={onOpenSettings}>
            <IconKey size={13} />AI keys &amp; settings
          </button>
        ) : null}
        {onCommandPalette ? (
          <button type="button" className="launch__kbd" onClick={onCommandPalette} aria-label="Open command palette">
            Command <kbd>{shortcutHint()}</kbd>
          </button>
        ) : null}
      </header>

      <main className="launch__main">
        <section
          className={`launch__hero${dragOver ? ' is-dragover' : ''}`.trim()}
          onDragOver={(event) => {
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragOver(false);
            void startFiles(() => importRawFiles(Array.from(event.dataTransfer.files)));
          }}
        >
          <div className="launch__stage">
            <span className="launch__stageicon"><IconImport size={22} /></span>
            <h1 className="launch__title">Drop footage. Direct the cut.</h1>
            <p className="launch__lede">
              Your media stays on this machine. Import a clip and the timeline is ready — or write a brief and let the AI
              Director plan the first cut.
            </p>
            <div className="launch__aspects" role="radiogroup" aria-label="Project frame">
              {ASPECTS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="radio"
                  aria-checked={aspect === item.id}
                  className={`launch__aspect${aspect === item.id ? ' is-active' : ''}`.trim()}
                  onClick={() => setAspect(item.id)}
                >
                  <span className="launch__aspectratio">{item.ratio}</span>
                  <span className="launch__aspectlabel">{item.label}</span>
                </button>
              ))}
            </div>
            <div className="launch__actions">
              <button type="button" className="launch__primary" disabled={busy} onClick={() => void startFiles(pickAndImportMedia)}>
                <IconFilm size={15} />{busy ? 'Importing…' : 'Import footage & edit'}
              </button>
              <button type="button" className="launch__secondary" disabled={busy} onClick={startBlank}>
                <IconPlus size={15} />Start blank project
              </button>
            </div>
            <p className="launch__drophint">…or drop video, audio and images straight onto this card</p>
          </div>

          <div className="launch__brief">
            <label className="launch__brieflabel" htmlFor="launch-prompt">
              <IconWand size={13} />Direct with AI
            </label>
            <textarea
              id="launch-prompt"
              className="launch__prompt"
              rows={3}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void startFiles(pickAndImportMedia);
                }
              }}
              placeholder="Optional: tell AI how to cut it — e.g. punchy 30s vertical reel, cut silences, warm film grade, bold captions."
            />
            <div className="launch__pills">
              {PROMPTS.map((suggestion) => (
                <button key={suggestion} type="button" className="launch__pill" onClick={() => setPrompt(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
            <div className="launch__aiActions">
              <button type="button" className="launch__primary" disabled={busy} onClick={() => void startFiles(pickAndImportMedia)}>
                <IconFilm size={15} />Import &amp; Direct with AI
              </button>
              <button type="button" className="launch__secondary" disabled={busy} onClick={startAiDirector}>
                <IconWand size={15} />Open in AI Director
              </button>
            </div>
            <p className="launch__briefnote">
              Import adds the footage and hands the brief to the AI Director. Open in AI Director starts empty. Press
              Ctrl/Cmd + Enter to run the import.
            </p>
          </div>
        </section>

        <section className="launch__recent" aria-label="Recent projects">
          <div className="launch__recenthead">
            <h2 className="launch__recenttitle">Recent projects</h2>
            {projects.length > 0 ? <span className="launch__recentcount">{projects.length}</span> : null}
          </div>
          {projects.length === 0 ? (
            <p className="launch__empty">Your saved projects will appear here — everything stays local on your device.</p>
          ) : (
            <div className="launch__grid">
              {projects.map((project) => (
                <ProjectCard key={project.id} project={project} onOpen={onOpenProject} onDelete={removeProject} />
              ))}
            </div>
          )}
        </section>

        <footer className="launch__foot">
          <span className="launch__footnote">Projects are plain JSON on this machine.</span>
        </footer>
      </main>
    </div>
  );
}
