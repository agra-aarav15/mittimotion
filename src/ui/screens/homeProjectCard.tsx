/**
 * Project cards for the Studio Launcher.
 *
 * A card shows what the saved project really is: one compositor frame built from
 * the project's own media still (or its honest slate when that still is missing),
 * the frame shape as an outline when the timeline has no clips yet, plus real
 * duration, clip count and updated time. Nothing here invents pixels or projects.
 */
import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '@/ui/primitives';
import { IconTrash } from '@/ui/icons';
import { projectDuration } from '@/core/project';
import { renderFrame } from '@/core/render/compositor';
import { motionDrawer } from '@/motion/drawer';
import type { Project } from '@/core/types';

const THUMB_SIZES: Record<string, { width: number; height: number }> = {
  '16:9': { width: 320, height: 180 },
  '9:16': { width: 180, height: 320 },
  '1:1': { width: 240, height: 240 },
  '4:5': { width: 200, height: 250 },
};

/** The project's own frame shape, in the notation the launcher badges use. */
export function ratioOf(project: Project): string {
  const { width, height } = project.settings;
  if (width === height) return '1:1';
  if (Math.abs(width / height - 4 / 5) < 0.02) return '4:5';
  return width > height ? '16:9' : '9:16';
}

/** Honest relative time; a real date past a month. */
function relativeTime(from: number, now = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - from) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'yesterday';
  if (days < 31) return `${days} days ago`;
  return new Date(from).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Decode a media still once; a missing/undecodable still resolves to null. */
const stillCache = new Map<string, HTMLImageElement | null>();
function loadStill(mediaId: string, src: string): Promise<HTMLImageElement | null> {
  const cached = stillCache.get(mediaId);
  if (cached !== undefined) return Promise.resolve(cached);
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      stillCache.set(mediaId, image);
      resolve(image);
    };
    image.onerror = () => {
      stillCache.set(mediaId, null);
      resolve(null);
    };
    image.src = src;
  });
}

/**
 * Draw a still with object-fit: cover — filled, centred, cropped, never squashed.
 * Returns false when the image carries no usable pixels, so the caller can keep
 * the honest outline rather than claim a frame it does not have.
 */
function drawCoverCrop(
  ctx: CanvasRenderingContext2D,
  image: HTMLImageElement,
  size: { width: number; height: number },
): boolean {
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (width <= 0 || height <= 0) return false;
  ctx.clearRect(0, 0, size.width, size.height);
  const scale = Math.max(size.width / width, size.height / height);
  const drawWidth = width * scale;
  const drawHeight = height * scale;
  ctx.drawImage(image, (size.width - drawWidth) / 2, (size.height - drawHeight) / 2, drawWidth, drawHeight);
  return true;
}

function ProjectCardThumbnail({ project }: { project: Project }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ratio = ratioOf(project);
  const size = THUMB_SIZES[ratio] ?? THUMB_SIZES['16:9'];
  const coverClip = project.clips.find((clip) => clip.mediaId && (clip.kind === 'video' || clip.kind === 'image'));
  const cover = coverClip?.mediaId;
  /** True only once a real frame has been painted; until then the outline covers the canvas. */
  const [rendered, setRendered] = useState(false);

  useEffect(() => {
    // A new project (or a different cover) has nothing painted on this canvas yet.
    setRendered(false);
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (coverClip) {
      const asset = cover ? project.media.find((item) => item.id === cover) : undefined;
      if (!asset?.thumbnailDataUrl) return;
      const clip = coverClip;
      let cancelled = false;
      void loadStill(asset.id, asset.thumbnailDataUrl).then((still) => {
        const ctx = canvas.getContext('2d');
        if (cancelled || !still || !ctx) return;
        if (canvas.width !== size.width || canvas.height !== size.height) {
          canvas.width = size.width;
          canvas.height = size.height;
        }
        // Sample inside the cover clip itself. A project-wide time can fall
        // outside this clip (short cover clip, or a cover that starts later),
        // and then renderFrame would have no source frame and paint black.
        const time = clip.start + Math.min(clip.duration * 0.5, Math.max(0.05, clip.duration - 0.05));
        renderFrame(ctx, {
          project,
          time,
          size,
          source: { getFrame: (active) => (active.mediaId === cover ? still : null) },
          motion: motionDrawer,
          showGuides: false,
        });
        // Only now is there a real frame behind the outline.
        if (!cancelled) setRendered(true);
      });
      return () => {
        cancelled = true;
      };
    }

    // No clip references media yet, but the bin may already hold a real still
    // (an import that has not been placed, or a media-only project). Draw that
    // still straight onto the card rather than showing an empty wireframe.
    const fallback = project.media.find(
      (item) => (item.kind === 'video' || item.kind === 'image') && Boolean(item.thumbnailDataUrl),
    );
    if (!fallback?.thumbnailDataUrl) return;
    let cancelled = false;
    void loadStill(fallback.id, fallback.thumbnailDataUrl).then((still) => {
      const ctx = canvas.getContext('2d');
      if (cancelled || !still || !ctx) return;
      if (canvas.width !== size.width || canvas.height !== size.height) {
        canvas.width = size.width;
        canvas.height = size.height;
      }
      if (drawCoverCrop(ctx, still, size) && !cancelled) setRendered(true);
    });
    return () => {
      cancelled = true;
    };
  }, [project, cover, coverClip, size.width, size.height]);

  return (
    <>
      {/* Always mounted: the paint effect needs the ref, and an unpainted
          canvas is transparent, so the thumb's own surface shows instead of a
          black rectangle. */}
      <canvas ref={canvasRef} className="launch__canvas" />
      {!rendered ? (
        <span className="launch__outline" style={{ aspectRatio: `${size.width} / ${size.height}` }}>
          <span className="launch__outline-ratio">{ratio}</span>
        </span>
      ) : null}
    </>
  );
}

/** One real library project: open it, or delete it behind a confirmation. */
export function ProjectCard({
  project,
  onOpen,
  onDelete,
}: {
  project: Project;
  onOpen?: (id: string) => void;
  onDelete: (project: Project) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const duration = projectDuration(project);
  return (
    <article className="launch__card">
      <button type="button" className="launch__cardopen" onClick={() => onOpen?.(project.id)}>
        <span className="launch__thumb">
          <ProjectCardThumbnail project={project} />
          <span className="launch__badge">{ratioOf(project)}</span>
          <span className="launch__duration">{duration > 0 ? formatDuration(duration) : 'Empty'}</span>
        </span>
        <span className="launch__cardbody">
          <span className="launch__cardtitle">{project.name}</span>
          <span className="launch__cardmeta">
            {project.clips.length} {project.clips.length === 1 ? 'clip' : 'clips'} · {relativeTime(project.updatedAt)}
          </span>
        </span>
      </button>
      <div className="launch__cardfoot">
        {confirming ? (
          <span className="launch__confirm">
            <button type="button" className="launch__confirmyes" onClick={() => onDelete(project)}>Delete</button>
            <button type="button" className="launch__confirmno" onClick={() => setConfirming(false)}>Keep</button>
          </span>
        ) : (
          <button
            type="button"
            className="launch__delete"
            aria-label={`Delete ${project.name}`}
            title="Delete this project"
            onClick={() => setConfirming(true)}
          >
            <IconTrash size={13} />
          </button>
        )}
      </div>
    </article>
  );
}
