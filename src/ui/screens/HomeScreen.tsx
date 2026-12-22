/**
 * Studio launcher — the bay's home screen.
 *
 * Layout follows the Studio Editing Bay design: 64 px header with the
 * MittiMotion serif wordmark and section nav, a director lead on the left, an
 * import + brief card on the right, then the real saved projects as a grid.
 * Every saved project is real: a compositor frame when clips exist, a clean
 * aspect outline when empty. No sample projects, no mock rows.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '@/ui/primitives';
import { shortcutHint } from '@/ui/shell/ScreenChrome';
import { IconFilm, IconImport, IconKey, IconPlus, IconWand } from '@/ui/icons';
import { BrandMark } from '@/ui/brand/BrandMark';
import { importRawFiles, pickAndImportMedia, type PickImportResult } from '@/ui/media/pickAndImport';
import { useEditorStore } from '@/core/store';
import { deleteProjectFromLibrary, LIBRARY_UPDATED_EVENT, listProjects } from '@/core/library';
import { AUTOSAVE_KEY } from '@/core/persist';
import { persistLiveProject } from '@/core/persistLive';
import type { MediaAsset, Project } from '@/core/types';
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
const PROMPTS = ['30 s beat-synced reel', 'Clean talking head · cut silences', 'Warm travel montage'];

/** The platform's own section nav, shared voice with the editor surfaces. */
function BayNav({ current }: { current: string }) {
  const items: Array<{ id: string; label: string; href: string }> = [
    { id: 'intro', label: 'Director', href: '#/intro' },
    { id: 'home', label: 'Projects', href: '#/home' },
    { id: 'editor', label: 'Editor', href: '#/editor' },
    { id: 'motion', label: 'Reference remix', href: '#/motion' },
    { id: 'captions', label: 'Captions', href: '#/captions' },
    { id: 'history', label: 'History', href: '#/history' },
  ];
  return (
    <nav className="bayhead__nav" aria-label="Sections">
      {items.map((item) => (
        <a
          key={item.id}
          href={item.href}
          className={`bayhead__link${current === item.id ? ' is-active' : ''}`.trim()}
          aria-current={current === item.id ? 'page' : undefined}
        >
          {item.label}
        </a>
      ))}
    </nav>
  );
}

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

  const latest = projects[0];

  return (
    <div className="launch" ref={launchRef} tabIndex={-1}>
      <header className="bayhead">
        <a className="bayhead__brand" href="#/home">
          <BrandMark size={28} />
          <span>MittiMotion</span>
        </a>
        <BayNav current="home" />
        <div className="bayhead__right">
          <span className="bayhead__runtime">{platformLabel}</span>
          {onOpenProjectFile ? (
            <button type="button" className="bayhead__quiet" onClick={() => void onOpenProjectFile()}>
              Open .mitti.json
            </button>
          ) : null}
          {onOpenSettings ? (
            <button type="button" className="bayhead__quiet" onClick={onOpenSettings}>
              <IconKey size={13} />
              Settings
            </button>
          ) : null}
          {onCommandPalette ? (
            <button
              type="button"
              className="bayhead__quiet bayhead__quiet--kbd"
              onClick={onCommandPalette}
              aria-label="Open command palette"
            >
              Command <kbd>{shortcutHint()}</kbd>
            </button>
          ) : null}
          <button type="button" className="bayhead__cta studio-press" disabled={busy} onClick={startBlank}>
            New project
          </button>
        </div>
      </header>

      <main className="bayhome__main">
        <section className="bayhome__top">
          <div className="bayhome__lead">
            <p className="baykicker">Studio bay · Workspace</p>
            <h1 className="bayhome__title">Start a cut or pick up where you left off.</h1>
            <p className="bayhome__lede">
              A local editing bay. Import footage, write one sentence for the AI Director, or cut every frame by hand.
              Your media never leaves this machine.
            </p>

            <div className="bayhome__framebar">
              <span className="bayhome__framelabel">Frame</span>
              <div className="bayaspects" role="radiogroup" aria-label="Project frame">
                {ASPECTS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={aspect === item.id}
                    className={`bayaspect${aspect === item.id ? ' is-active' : ''}`.trim()}
                    onClick={() => setAspect(item.id)}
                  >
                    <span className="bayaspect__ratio t-mono">{item.ratio}</span>
                    <span className="bayaspect__label">{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="bayhome__actions">
              <button
                type="button"
                className="baybtn baybtn--primary studio-press"
                disabled={busy}
                onClick={() => void startFiles(pickAndImportMedia)}
              >
                <IconFilm size={15} />
                {busy ? 'Importing…' : 'Import media'}
              </button>
              <button type="button" className="baybtn studio-press" disabled={busy} onClick={startBlank}>
                <IconPlus size={15} />
                Start blank project
              </button>
              {latest && onOpenProject ? (
                <button type="button" className="baybtn baybtn--quiet studio-press" onClick={() => onOpenProject(latest.id)}>
                  Resume {latest.name}
                </button>
              ) : null}
            </div>
            <p className="bayhome__hint">
              Projects are plain JSON on this machine. {projects.length > 0 ? `${projects.length} saved locally.` : 'Nothing saved yet.'}
            </p>
          </div>

          <section
            className={`bayimport${dragOver ? ' is-dragover' : ''}`.trim()}
            aria-label="Import media or reference"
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
            <div className="bayimport__head">
              <span className="bayimport__icon" aria-hidden="true">
                <IconImport size={16} />
              </span>
              <h2 className="bayimport__title">Import media or reference</h2>
              <button
                type="button"
                className="baybtn baybtn--small studio-press"
                disabled={busy}
                onClick={() => void startFiles(pickAndImportMedia)}
              >
                Browse files
              </button>
            </div>

            <div className="baydrop">
              <p className="baydrop__line">Drop video, audio or images here</p>
              <p className="baydrop__sub">MP4, MOV, WebM, MP3, WAV, PNG or JPG · files stay local</p>
            </div>

            <label className="bayimport__label" htmlFor="launch-prompt">
              <IconWand size={13} />
              Director brief
            </label>
            <textarea
              id="launch-prompt"
              className="bayimport__prompt"
              rows={3}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
                  event.preventDefault();
                  void startFiles(pickAndImportMedia);
                }
              }}
              placeholder="Optional: tell the Director how to cut it — e.g. punchy 20 s vertical reel, cut silences, warm film grade, bold captions."
            />
            <div className="bayimport__pills">
              {PROMPTS.map((suggestion) => (
                <button key={suggestion} type="button" className="baypill studio-press" onClick={() => setPrompt(suggestion)}>
                  {suggestion}
                </button>
              ))}
            </div>
            <div className="bayimport__actions">
              <button
                type="button"
                className="baybtn baybtn--primary studio-press"
                disabled={busy}
                onClick={() => void startFiles(pickAndImportMedia)}
              >
                <IconFilm size={15} />
                Import &amp; direct with AI
              </button>
              <button type="button" className="baybtn studio-press" disabled={busy} onClick={startAiDirector}>
                <IconWand size={15} />
                Open AI Director
              </button>
            </div>
            <p className="bayimport__note">
              Import adds the footage and hands the brief to the AI Director. Open AI Director starts empty. Ctrl/Cmd + Enter
              runs the import.
            </p>
          </section>
        </section>

        <section className="bayrecent" aria-label="Recent projects">
          <div className="bayrecent__head">
            <h2 className="bayrecent__title">Projects</h2>
            {projects.length > 0 ? <span className="bayrecent__count t-mono">{projects.length}</span> : null}
          </div>
          {projects.length === 0 ? (
            <p className="bayrecent__empty">
              No saved projects yet. Import a clip or start blank — your work appears here and stays local.
            </p>
          ) : (
            <div className="bayrecent__grid">
              {projects.map((project) => (
                <ProjectCard key={project.id} project={project} onOpen={onOpenProject} onDelete={removeProject} />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
