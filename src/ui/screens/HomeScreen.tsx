import { useEffect, useState } from 'react';
import { ScreenChrome, SectionLabel } from '@/ui/shell/ScreenChrome';
import { Button, Tag } from '@/ui/primitives';
import { listLibraryEntries, type LibraryEntry } from '@/core/library';
import { AspectDiagram, type Ratio } from '@/ui/frames';
import { FrameStill } from '@/ui/primitives';
import { formatDuration } from '@/ui/primitives';
import {
  MOCK_ASPECTS,
  MOCK_PROJECTS,
  type UiAspectPreset,
  type UiProjectSummary,
} from '@/ui/mock';
import {
  IconArrowRight,
  IconArrowUpRight,
  IconDrive,
  IconExternal,
  IconPlus,
} from '@/ui/icons';
import './screens.css';

export interface HomeScreenProps {
  projects?: UiProjectSummary[];
  aspects?: UiAspectPreset[];
  platformLabel?: string;
  onOpenProject?: (projectId: string) => void;
  onCreateProject?: (aspectId: UiAspectPreset['id']) => void;
  onOpenSettings?: () => void;
  onOpenImport?: () => void;
  onCommandPalette?: () => void;
  /** opens a .mitti.json project file from disk (native picker on desktop) */
  onOpenProjectFile?: () => Promise<void>;
}

interface BuildStatusRow {
  label: string;
  note: string;
  tag: string;
  tone: 'outline' | 'neutral' | 'warning';
}

function toSummary(entry: LibraryEntry): UiProjectSummary {
  const aspectId =
    entry.resolution.split('×').length === 2 && entry.aspectLabel.startsWith('Square')
      ? 'square'
      : entry.aspectLabel.startsWith('Landscape')
        ? 'landscape'
        : entry.aspectLabel.startsWith('Portrait')
          ? 'portrait'
          : 'vertical';
  const updated = new Date(entry.updatedAt);
  const minutes = Math.round((Date.now() - entry.updatedAt) / 60000);
  return {
    id: entry.id,
    name: entry.name,
    aspectId: aspectId as UiProjectSummary['aspectId'],
    aspectLabel: entry.aspectLabel,
    resolution: entry.resolution,
    fps: entry.fps,
    durationSec: entry.durationSec,
    clipCount: entry.clipCount,
    mediaCount: entry.mediaCount,
    updatedLabel: minutes < 1 ? 'Just now' : minutes < 60 ? `${minutes} min ago` : updated.toLocaleDateString(),
    createdAtLabel: updated.toLocaleDateString(),
  };
}

/**
 * Honest capability status for this build. Update as milestones land; never
 * claim more than the repo can actually do.
 */
const BUILD_STATUS: BuildStatusRow[] = [
  { label: 'Import + probe', note: 'media engine', tag: 'in build', tone: 'neutral' },
  { label: 'Timeline + undo', note: 'editor core', tag: 'in build', tone: 'neutral' },
  { label: 'Compositor preview', note: 'render path', tag: 'in build', tone: 'neutral' },
  { label: 'MP4 export', note: 'export pipeline', tag: 'in build', tone: 'neutral' },
  { label: 'Master auto-edit', note: 'dual engine', tag: 'in build', tone: 'neutral' },
  { label: 'AI agent', note: 'provider', tag: 'needs key', tone: 'warning' },
];

/**
 * Library / Home. Editorial, list-first: big statement type, a hairline project
 * register, a start panel with aspect presets, and honest build status.
 */
export default function HomeScreen({
  projects,
  aspects = MOCK_ASPECTS,
  platformLabel,
  onOpenProject,
  onCreateProject,
  onOpenSettings,
  onOpenImport,
  onCommandPalette,
  onOpenProjectFile,
}: HomeScreenProps) {
  const [aspect, setAspect] = useState<UiAspectPreset['id']>('vertical');
  const selectedAspect = aspects.find((a) => a.id === aspect) ?? aspects[0];
  const [library, setLibrary] = useState<UiProjectSummary[]>(() => projects ?? listLibraryEntries().map(toSummary));

  useEffect(() => {
    if (projects) return;
    setLibrary(listLibraryEntries().map(toSummary));
  }, [projects]);

  const visible = projects ?? library;

  return (
    <ScreenChrome
      active="library"
      platformLabel={platformLabel}
      onOpenLibrary={() => undefined}
      onOpenSettings={onOpenSettings}
      onCommandPalette={onCommandPalette}
    >
      <div className="home">
        <div className="home__inner">
          <section className="home__hero" aria-labelledby="home-title">
            <div className="home__heromain">
              <div className="home__kicker">
                <span className="t-eyebrow">Library</span>
                <span className="home__kicker-dot" aria-hidden="true" />
                <span className="t-meta">
                  {String(visible.length).padStart(2, '0')} projects on this device
                </span>
              </div>
              <h1 className="home__title" id="home-title">
                Everything starts
                <br />
                as footage.
              </h1>
              <p className="home__lede">
                Open a project, or start from an empty timeline. Media is read from your disk and
                referenced in place — no account, no upload, no telemetry.
              </p>
              <div className="home__heroactions">
                <Button variant="ghost" size="lg" onClick={onOpenImport} iconRight={<IconArrowRight size={15} />}>
                  Import &amp; brief
                </Button>
              </div>
            </div>

            <div className="home__start">
              <SectionLabel index="01" right={<span className="t-meta">{selectedAspect.ratio}</span>}>
                New project
              </SectionLabel>
              <div className="home__aspects" role="radiogroup" aria-label="Project aspect ratio">
                {aspects.map((item) => {
                  const checked = item.id === aspect;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={checked}
                      className={`home__aspect ${checked ? 'is-checked' : ''}`.trim()}
                      onClick={() => setAspect(item.id)}
                    >
                      <AspectDiagram ratio={item.ratio as Ratio} active={checked} />
                      <span className="home__aspect-label">{item.label}</span>
                      <span className="home__aspect-dims t-mono">{item.ratio}</span>
                    </button>
                  );
                })}
              </div>
              <Button
                variant="primary"
                block
                onClick={() => onCreateProject?.(aspect)}
                iconLeft={<IconPlus size={15} />}
              >
                Start a project
              </Button>
              <p className="home__startnote t-meta">
                {selectedAspect.dimensions} · 30 fps · changeable later
              </p>
            </div>
          </section>

          <hr className="u-rule" />

          <div className="home__grid">
            <section className="home__projects" aria-labelledby="projects-heading">
              <SectionLabel
                index="02"
                right={
                  <button
                    type="button"
                    className="home__openfile"
                    disabled={!onOpenProjectFile}
                    title={
                      onOpenProjectFile
                        ? 'Open a .mitti.json project file from your disk'
                        : 'Needs the app shell wiring (AppShell passes the file-open handler)'
                    }
                    onClick={() => {
                      void onOpenProjectFile?.();
                    }}
                  >
                    Open project file
                    <IconExternal size={12} />
                  </button>
                }
              >
                <span id="projects-heading">Projects</span>
              </SectionLabel>

              {visible.length === 0 ? (
                <div className="home__empty">
                  <h2 className="home__empty-title">No projects yet.</h2>
                  <p className="home__empty-body">
                    Start one above, or import footage you already have. Projects are files on your
                    disk; they open without an account on any machine you sign in to.
                  </p>
                </div>
              ) : (
                <ul className="projlist">
                  {visible.map((project, index) => (
                    <li key={project.id}>
                      <button
                        type="button"
                        className="projrow"
                        onClick={() => onOpenProject?.(project.id)}
                        aria-label={`Open ${project.name}`}
                      >
                        <span className="projrow__index t-num">{String(index + 1).padStart(2, '0')}</span>
                        <span className="projrow__thumb" aria-hidden="true">
                          <FrameStill seed={project.name.length * 7 + index} />
                        </span>
                        <span className="projrow__main">
                          <span className="projrow__name">{project.name}</span>
                          <span className="projrow__meta t-meta">
                            {project.mediaCount} media · {project.clipCount} clips · {project.updatedLabel}
                          </span>
                        </span>
                        <span className="projrow__aspect">
                          <Tag tone="outline">{project.aspectLabel}</Tag>
                        </span>
                        <span className="projrow__dur t-num">
                          {project.durationSec > 0 ? formatDuration(project.durationSec) : '—'}
                        </span>
                        <span className="projrow__res t-mono">
                          {project.resolution}
                        </span>
                        <span className="projrow__go" aria-hidden="true">
                          <IconArrowUpRight size={15} />
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <button type="button" className="home__newrow" onClick={() => onCreateProject?.(aspect)}>
                <IconPlus size={14} />
                Start something new
              </button>
            </section>

            <aside className="home__rail" aria-label="Project and build information">
              <div className="home__panel">
                <SectionLabel right={<span className="t-meta">this build</span>}>Build status</SectionLabel>
                <ul className="statuslist">
                  {BUILD_STATUS.map((row) => (
                    <li className="statuslist__row" key={row.label}>
                      <span className="statuslist__label">
                        {row.label}
                        <span className="statuslist__note t-mono">{row.note}</span>
                      </span>
                      <Tag tone={row.tone}>{row.tag}</Tag>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="home__panel">
                <SectionLabel index="03">Providers</SectionLabel>
                <p className="home__paneltext">
                  No provider connected. The agent needs a key you own — OpenAI-compatible, Gemini,
                  Anthropic, or a local model on this machine.
                </p>
                <Button variant="secondary" size="sm" onClick={onOpenSettings} iconRight={<IconArrowRight size={13} />}>
                  Open providers
                </Button>
              </div>

              <p className="home__locality">
                <IconDrive size={14} />
                Projects and media never leave this device.
              </p>
            </aside>
          </div>

          <footer className="home__foot">
            <span className="t-meta">MittiMotion v2 · local-first video editor</span>
            <span className="t-meta">Windows · Linux · Android</span>
          </footer>
        </div>
      </div>
    </ScreenChrome>
  );
}
