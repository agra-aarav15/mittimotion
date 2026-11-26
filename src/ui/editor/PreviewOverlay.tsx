/**
 * Direct On-Canvas Transform Gizmos & Inline Text Editing Overlay.
 *
 * Sits transparently over `<PreviewCanvas>` inside `<MonitorFrame>`, aligned
 * 1:1 with the rendered frame. Coordinates map linearly from CSS pixels to
 * project authoring space (`project.settings.width x height`), matching the
 * deterministic compositor in `src/core/render/`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { clipsAtTime, DEFAULT_TEXT_STYLE, trackById } from '@/core/project';
import { resolveNumericProp } from '@/core/keyframes';
import { coverScale, mediaSizeForClip, pointInClipGeometry } from '@/core/render/geometry';
import { buildTextLayout } from '@/core/render/text';
import { useEditorStore } from '@/core/store';
import type { Clip, ClipKind, Project, Transform } from '@/core/types';
import { clamp } from '@/core/util';
import { getMotionTemplate } from '@/motion/registry';

export const VISUAL_OVERLAY_KINDS: ReadonlySet<ClipKind> = new Set<ClipKind>([
  'video',
  'image',
  'text',
  'shape',
  'motion',
]);

export interface OverlayBox {
  centreX: number;
  centreY: number;
  width: number;
  height: number;
  rotation: number;
}

export interface SnapGuideResult {
  x: number;
  y: number;
  /** Normalized 0..1 position of the vertical snap hairline, or null */
  guideX: number | null;
  /** Normalized 0..1 position of the horizontal snap hairline, or null */
  guideY: number | null;
}

export interface EditableTextSpec {
  kind: 'text' | 'motion';
  paramKey?: string;
  value: string;
}

export type HandleKind = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';

const SNAP_FRACTIONS = [1 / 3, 0.5, 2 / 3] as const;

let measureCanvasCtx: CanvasRenderingContext2D | null | undefined;
function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (measureCanvasCtx !== undefined) return measureCanvasCtx;
  if (typeof document === 'undefined') {
    measureCanvasCtx = null;
    return null;
  }
  const canvas = document.createElement('canvas');
  measureCanvasCtx = canvas.getContext('2d');
  return measureCanvasCtx;
}

/** True when a clip is visually transformable on the monitor overlay. */
export function isVisualOverlayClip(clip: Clip): boolean {
  return VISUAL_OVERLAY_KINDS.has(clip.kind);
}

/** Active visual clips at `timeSec` on non-hidden tracks, bottom-to-top. */
export function visibleOverlayClips(project: Project, timeSec: number): Clip[] {
  return clipsAtTime(project, timeSec).filter((clip) => {
    if (!isVisualOverlayClip(clip)) return false;
    const track = trackById(project, clip.trackId);
    return Boolean(track && !track.hidden);
  });
}

function estimateTextDimensions(clip: Clip, projW: number): { width: number; height: number } {
  const style = clip.text ?? DEFAULT_TEXT_STYLE;
  const raw = (style.uppercase ? style.text.toUpperCase() : style.text) || 'Text';
  const maxWidth = Math.max(1, projW * 0.82);

  const ctx = getMeasureCtx();
  if (ctx) {
    try {
      const layout = buildTextLayout(ctx, style, Math.max(1, style.fontSize), maxWidth);
      if (Number.isFinite(layout.blockWidth) && layout.blockWidth > 0 && Number.isFinite(layout.blockHeight) && layout.blockHeight > 0) {
        return { width: layout.blockWidth, height: layout.blockHeight };
      }
    } catch {
      // Fall through to deterministic estimate in non-canvas environments.
    }
  }

  const lines = raw.split('\n');
  const longest = lines.reduce((m, line) => Math.max(m, line.length), 1);
  const lineHeight = Math.max(1, style.fontSize) * Math.max(0.5, style.lineHeight);
  const padding = Math.max(0, style.padding);
  const estWidth = Math.min(maxWidth, Math.max(style.fontSize * 1.4, longest * style.fontSize * 0.56 + padding * 2));
  const estHeight = Math.max(lineHeight + padding * 2, lines.length * lineHeight + padding * 2);
  return { width: estWidth, height: estHeight };
}

/**
 * Compute a clip's bounding box in project authoring coordinates `(0..width, 0..height)`
 * matching the compositor's transform pivot `(centreX, centreY)` and scale/rotation.
 */
export function getClipOverlayBox(clip: Clip, project: Project, timeSec: number): OverlayBox {
  const projW = Math.max(1, project.settings.width || 1080);
  const projH = Math.max(1, project.settings.height || 1920);
  const localTime = clamp(timeSec - clip.start, 0, Math.max(0, clip.duration));

  const tx = resolveNumericProp(clip, 'x', localTime, clip.transform.x);
  const ty = resolveNumericProp(clip, 'y', localTime, clip.transform.y);
  const tScale = Math.abs(resolveNumericProp(clip, 'scale', localTime, clip.transform.scale));
  const rotation = resolveNumericProp(clip, 'rotation', localTime, clip.transform.rotation);

  const centreX = projW / 2 + tx;
  const centreY = projH / 2 + ty;

  if (clip.kind === 'video' || clip.kind === 'image') {
    const mediaSize = mediaSizeForClip(project, clip);
    if (mediaSize && mediaSize.width > 0 && mediaSize.height > 0) {
      const fit = coverScale(mediaSize.width, mediaSize.height, projW, projH);
      return {
        centreX,
        centreY,
        width: mediaSize.width * fit * tScale,
        height: mediaSize.height * fit * tScale,
        rotation,
      };
    }
    return { centreX, centreY, width: projW * tScale, height: projH * tScale, rotation };
  }

  if (clip.kind === 'text') {
    const dims = estimateTextDimensions(clip, projW);
    return {
      centreX,
      centreY,
      width: Math.max(48, dims.width * tScale),
      height: Math.max(32, dims.height * tScale),
      rotation,
    };
  }

  if (clip.kind === 'shape') {
    const label = clip.label?.toLowerCase() ?? '';
    const isBackdrop = label.includes('backdrop') || label.includes('bg') || label.includes('full');
    return {
      centreX,
      centreY,
      width: (isBackdrop ? projW : projW * 0.4) * tScale,
      height: (isBackdrop ? projH : projH * 0.22) * tScale,
      rotation,
    };
  }

  // motion
  return {
    centreX,
    centreY,
    width: projW * 0.8 * tScale,
    height: projH * 0.56 * tScale,
    rotation,
  };
}

/**
 * Hit-test visible clips at `(canvasX, canvasY)` in project authoring space.
 * Returns the topmost matching clip (highest track render order), or `null`.
 */
export function hitTestOverlayClips(
  project: Project,
  timeSec: number,
  canvasX: number,
  canvasY: number,
): Clip | null {
  const visible = visibleOverlayClips(project, timeSec);
  for (let i = visible.length - 1; i >= 0; i -= 1) {
    const clip = visible[i]!;
    const box = getClipOverlayBox(clip, project, timeSec);
    if (pointInClipGeometry(box, canvasX, canvasY)) return clip;
  }
  return null;
}

/**
 * Magnetic snap for clip translation (`transform.x`, `transform.y`) against
 * center X/Y (0.5) and rule-of-thirds lines (1/3, 2/3).
 */
export function snapOverlayTranslation(
  x: number,
  y: number,
  projW: number,
  projH: number,
  thresholdPx = 14,
  disableSnap = false,
): SnapGuideResult {
  const roundedX = Math.round(x * 100) / 100;
  const roundedY = Math.round(y * 100) / 100;
  if (disableSnap || thresholdPx <= 0) {
    return { x: roundedX, y: roundedY, guideX: null, guideY: null };
  }

  const cx = projW / 2 + x;
  const cy = projH / 2 + y;

  let snappedX = roundedX;
  let guideX: number | null = null;
  let bestDx = thresholdPx + 1e-6;
  for (const frac of SNAP_FRACTIONS) {
    const target = projW * frac;
    const dist = Math.abs(cx - target);
    if (dist <= bestDx) {
      bestDx = dist;
      snappedX = Math.round((target - projW / 2) * 100) / 100;
      guideX = frac;
    }
  }

  let snappedY = roundedY;
  let guideY: number | null = null;
  let bestDy = thresholdPx + 1e-6;
  for (const frac of SNAP_FRACTIONS) {
    const target = projH * frac;
    const dist = Math.abs(cy - target);
    if (dist <= bestDy) {
      bestDy = dist;
      snappedY = Math.round((target - projH / 2) * 100) / 100;
      guideY = frac;
    }
  }

  return { x: snappedX, y: snappedY, guideX, guideY };
}

/** Inspect whether a clip supports inline double-click text editing on the canvas. */
export function getEditableTextSpec(clip: Clip): EditableTextSpec | null {
  if (clip.kind === 'text') {
    return {
      kind: 'text',
      value: clip.text?.text ?? DEFAULT_TEXT_STYLE.text,
    };
  }
  if (clip.kind === 'motion' && clip.motion) {
    const params = clip.motion.params ?? {};
    for (const key of ['headline', 'title', 'text', 'name'] as const) {
      if (Object.prototype.hasOwnProperty.call(params, key)) {
        return {
          kind: 'motion',
          paramKey: key,
          value: String(params[key] ?? ''),
        };
      }
    }
    const template = getMotionTemplate(clip.motion.templateId);
    const firstTextParam = template?.params.find(
      (param) =>
        param.type === 'text' &&
        (param.key === 'headline' || param.key === 'title' || param.key === 'text' || param.key === 'name'),
    );
    if (firstTextParam) {
      return {
        kind: 'motion',
        paramKey: firstTextParam.key,
        value: String(params[firstTextParam.key] ?? firstTextParam.default ?? ''),
      };
    }
  }
  return null;
}

/** Build the `setClipProps` patch for committing inline text edits. */
export function buildInlineTextCommitProps(clip: Clip, nextValue: string): Partial<Clip> | null {
  const spec = getEditableTextSpec(clip);
  if (!spec) return null;
  if (spec.kind === 'text') {
    const trimmedPreview = nextValue.trim().slice(0, 40);
    return {
      text: { ...(clip.text ?? DEFAULT_TEXT_STYLE), text: nextValue },
      ...(trimmedPreview ? { label: trimmedPreview } : {}),
    };
  }
  if (spec.kind === 'motion' && clip.motion && spec.paramKey) {
    const nextParams = { ...clip.motion.params, [spec.paramKey]: nextValue };
    return {
      motion: { ...clip.motion, params: nextParams },
    };
  }
  return null;
}

function roundTransform(t: Transform): Transform {
  const r2 = (n: number) => {
    const v = Math.round(n * 100) / 100;
    return Object.is(v, -0) ? 0 : v;
  };
  const r3 = (n: number) => {
    const v = Math.round(n * 1000) / 1000;
    return Object.is(v, -0) ? 0 : v;
  };
  return {
    x: r2(t.x),
    y: r2(t.y),
    scale: clamp(r3(t.scale), 0.05, 10),
    rotation: r2(t.rotation),
  };
}

export interface PreviewOverlayProps {
  project: Project;
  timeSec: number;
  selectedClipId?: string;
  onSelectClip?: (clipId: string) => void;
  onClearSelection?: () => void;
  onLiveTransformChange?: (clipId: string, transform: Transform | null) => void;
  onCommitTransform?: (clipId: string, transform: Transform) => void;
}

const SCALE_HANDLES: Array<{ id: Exclude<HandleKind, 'rotate'>; label: string; cursor: string; leftPct: number; topPct: number }> = [
  { id: 'nw', label: 'Scale top-left', cursor: 'nwse-resize', leftPct: 0, topPct: 0 },
  { id: 'n', label: 'Scale top', cursor: 'ns-resize', leftPct: 50, topPct: 0 },
  { id: 'ne', label: 'Scale top-right', cursor: 'nesw-resize', leftPct: 100, topPct: 0 },
  { id: 'e', label: 'Scale right', cursor: 'ew-resize', leftPct: 100, topPct: 50 },
  { id: 'se', label: 'Scale bottom-right', cursor: 'nwse-resize', leftPct: 100, topPct: 100 },
  { id: 's', label: 'Scale bottom', cursor: 'ns-resize', leftPct: 50, topPct: 100 },
  { id: 'sw', label: 'Scale bottom-left', cursor: 'nesw-resize', leftPct: 0, topPct: 100 },
  { id: 'w', label: 'Scale left', cursor: 'ew-resize', leftPct: 0, topPct: 50 },
];

export function PreviewOverlay({
  project,
  timeSec,
  selectedClipId: propSelectedClipId,
  onSelectClip,
  onClearSelection,
  onLiveTransformChange,
  onCommitTransform,
}: PreviewOverlayProps) {
  const storeSelectedClipId = useEditorStore((s) => s.selection.clipIds[0]);
  const selectedClipId = propSelectedClipId !== undefined ? propSelectedClipId : storeSelectedClipId;

  const overlayRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  const [dragState, setDragState] = useState<{
    clipId: string;
    transform: Transform;
    guideX: number | null;
    guideY: number | null;
  } | null>(null);

  const [editing, setEditing] = useState<{
    clipId: string;
    value: string;
    initialValue: string;
  } | null>(null);

  const projW = Math.max(1, project.settings.width || 1080);
  const projH = Math.max(1, project.settings.height || 1920);

  const visible = useMemo(() => visibleOverlayClips(project, timeSec), [project, timeSec]);
  const selectedClip = useMemo(
    () => (selectedClipId ? visible.find((clip) => clip.id === selectedClipId) ?? null : null),
    [visible, selectedClipId],
  );

  const effectiveSelectedClip = useMemo(() => {
    if (!selectedClip) return null;
    if (dragState && dragState.clipId === selectedClip.id) {
      return { ...selectedClip, transform: dragState.transform };
    }
    return selectedClip;
  }, [selectedClip, dragState]);

  const selectedBox = useMemo(
    () => (effectiveSelectedClip ? getClipOverlayBox(effectiveSelectedClip, project, timeSec) : null),
    [effectiveSelectedClip, project, timeSec],
  );

  // Close inline text editor if the playhead moves off the clip or selection changes.
  useEffect(() => {
    if (!editing) return;
    const stillVisible = visible.some((clip) => clip.id === editing.clipId);
    if (!stillVisible) setEditing(null);
  }, [editing, visible]);

  // Focus & select text when inline editor opens.
  useEffect(() => {
    if (!editing || !editorRef.current) return;
    editorRef.current.focus();
    editorRef.current.select();
  }, [editing?.clipId]);

  const selectClip = useCallback(
    (clipId: string) => {
      if (onSelectClip) onSelectClip(clipId);
      else useEditorStore.getState().selectClip(clipId);
    },
    [onSelectClip],
  );

  const clearSelection = useCallback(() => {
    if (onClearSelection) onClearSelection();
    else useEditorStore.getState().clearSelection();
  }, [onClearSelection]);

  const commitTransform = useCallback(
    (clipId: string, transform: Transform) => {
      if (onCommitTransform) onCommitTransform(clipId, transform);
      else useEditorStore.getState().setClipProps(clipId, { transform });
    },
    [onCommitTransform],
  );

  const toProjectCoords = useCallback(
    (clientX: number, clientY: number): { x: number; y: number; scaleX: number } => {
      const rect = overlayRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) {
        return { x: projW / 2, y: projH / 2, scaleX: 1 };
      }
      const x = ((clientX - rect.left) / rect.width) * projW;
      const y = ((clientY - rect.top) / rect.height) * projH;
      return { x, y, scaleX: projW / rect.width };
    },
    [projW, projH],
  );

  const commitInlineText = useCallback(() => {
    if (!editing) return;
    const targetClip = project.clips.find((c) => c.id === editing.clipId);
    const nextValue = editing.value;
    const initial = editing.initialValue;
    setEditing(null);
    if (!targetClip || nextValue === initial) return;
    const props = buildInlineTextCommitProps(targetClip, nextValue);
    if (props) useEditorStore.getState().setClipProps(targetClip.id, props);
  }, [editing, project.clips]);

  const startDrag = useCallback(
    (
      clip: Clip,
      mode: 'move' | HandleKind,
      event: ReactPointerEvent<HTMLElement>,
    ) => {
      const track = trackById(project, clip.trackId);
      if (track?.locked) return;

      event.stopPropagation();
      event.preventDefault();

      const startPt = toProjectCoords(event.clientX, event.clientY);
      const origTransform: Transform = { ...clip.transform };
      const box = getClipOverlayBox(clip, project, timeSec);
      const startDist = Math.max(12, Math.hypot(startPt.x - box.centreX, startPt.y - box.centreY));
      const startAngle = Math.atan2(startPt.y - box.centreY, startPt.x - box.centreX) * (180 / Math.PI);
      const snapThreshold = Math.max(8, 10 * startPt.scaleX);

      let latestTransform: Transform = origTransform;
      let moved = false;

      const onPointerMove = (moveEvent: PointerEvent) => {
        const pt = toProjectCoords(moveEvent.clientX, moveEvent.clientY);
        const dx = pt.x - startPt.x;
        const dy = pt.y - startPt.y;
        if (!moved && Math.hypot(moveEvent.clientX - event.clientX, moveEvent.clientY - event.clientY) > 2) {
          moved = true;
        }

        if (mode === 'move') {
          let rawX = origTransform.x + dx;
          let rawY = origTransform.y + dy;
          if (moveEvent.shiftKey) {
            if (Math.abs(dx) >= Math.abs(dy)) rawY = origTransform.y;
            else rawX = origTransform.x;
          }
          const snapped = snapOverlayTranslation(
            rawX,
            rawY,
            projW,
            projH,
            snapThreshold,
            moveEvent.altKey,
          );
          latestTransform = roundTransform({
            ...origTransform,
            x: snapped.x,
            y: snapped.y,
          });
          setDragState({
            clipId: clip.id,
            transform: latestTransform,
            guideX: snapped.guideX,
            guideY: snapped.guideY,
          });
          onLiveTransformChange?.(clip.id, latestTransform);
          return;
        }

        if (mode === 'rotate') {
          const currentAngle = Math.atan2(pt.y - box.centreY, pt.x - box.centreX) * (180 / Math.PI);
          let nextRotation = origTransform.rotation + (currentAngle - startAngle);
          if (moveEvent.shiftKey) {
            nextRotation = Math.round(nextRotation / 15) * 15;
          }
          latestTransform = roundTransform({
            ...origTransform,
            rotation: nextRotation,
          });
          setDragState({
            clipId: clip.id,
            transform: latestTransform,
            guideX: null,
            guideY: null,
          });
          onLiveTransformChange?.(clip.id, latestTransform);
          return;
        }

        // Scale handles (4 corners + 4 edges)
        const radians = (origTransform.rotation * Math.PI) / 180;
        const relX = pt.x - box.centreX;
        const relY = pt.y - box.centreY;
        const localX = relX * Math.cos(-radians) - relY * Math.sin(-radians);
        const localY = relX * Math.sin(-radians) + relY * Math.cos(-radians);

        const startRelX = startPt.x - box.centreX;
        const startRelY = startPt.y - box.centreY;
        const startLocalX = startRelX * Math.cos(-radians) - startRelY * Math.sin(-radians);
        const startLocalY = startRelX * Math.sin(-radians) + startRelY * Math.cos(-radians);

        let ratio = 1;
        if (mode === 'n' || mode === 's') {
          ratio = Math.abs(localY) / Math.max(12, Math.abs(startLocalY));
        } else if (mode === 'e' || mode === 'w') {
          ratio = Math.abs(localX) / Math.max(12, Math.abs(startLocalX));
        } else {
          const currentDist = Math.max(8, Math.hypot(relX, relY));
          ratio = currentDist / startDist;
        }

        latestTransform = roundTransform({
          ...origTransform,
          scale: clamp(origTransform.scale * ratio, 0.05, 10),
        });
        setDragState({
          clipId: clip.id,
          transform: latestTransform,
          guideX: null,
          guideY: null,
        });
        onLiveTransformChange?.(clip.id, latestTransform);
      };

      const cleanup = () => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('keydown', onKeyDown);
      };

      const onPointerUp = () => {
        cleanup();
        setDragState(null);
        onLiveTransformChange?.(clip.id, null);
        if (moved) {
          commitTransform(clip.id, latestTransform);
        }
      };

      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === 'Escape') {
          cleanup();
          setDragState(null);
          onLiveTransformChange?.(clip.id, null);
        }
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('keydown', onKeyDown);
    },
    [commitTransform, onLiveTransformChange, projH, projW, project, timeSec, toProjectCoords],
  );

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (editing) return;
    const pt = toProjectCoords(event.clientX, event.clientY);
    const hit = hitTestOverlayClips(project, timeSec, pt.x, pt.y);
    if (!hit) {
      if (!event.shiftKey && !event.ctrlKey && !event.metaKey) {
        clearSelection();
      }
      return;
    }
    selectClip(hit.id);
    startDrag(hit, 'move', event);
  };

  const handleStageDoubleClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const pt = toProjectCoords(event.clientX, event.clientY);
    const hit = hitTestOverlayClips(project, timeSec, pt.x, pt.y) ?? selectedClip;
    if (!hit) return;
    const spec = getEditableTextSpec(hit);
    if (!spec) return;
    event.stopPropagation();
    selectClip(hit.id);
    setEditing({
      clipId: hit.id,
      value: spec.value,
      initialValue: spec.value,
    });
  };

  const handleEditorKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      setEditing(null);
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commitInlineText();
    }
  };

  const editingClip = editing ? visible.find((c) => c.id === editing.clipId) ?? null : null;
  const editingBox = editingClip ? getClipOverlayBox(editingClip, project, timeSec) : null;

  return (
    <div
      ref={overlayRef}
      className={`edstage__overlay ${dragState ? 'is-dragging' : ''}`.trim()}
      data-testid="preview-overlay"
      onPointerDown={handleStagePointerDown}
      onDoubleClick={handleStageDoubleClick}
    >
      {/* Magnetic center & rule-of-thirds snap guides */}
      {dragState?.guideX != null ? (
        <span
          className="edgizmo__snap edgizmo__snap--x"
          style={{ left: `${dragState.guideX * 100}%` }}
          data-testid="snap-guide-x"
          aria-hidden="true"
        />
      ) : null}
      {dragState?.guideY != null ? (
        <span
          className="edgizmo__snap edgizmo__snap--y"
          style={{ top: `${dragState.guideY * 100}%` }}
          data-testid="snap-guide-y"
          aria-hidden="true"
        />
      ) : null}

      {/* Selection transform gizmo */}
      {selectedClip && selectedBox && !editing ? (
        <div
          className="edgizmo"
          data-testid="transform-gizmo"
          data-clip-id={selectedClip.id}
          style={{
            left: `${(selectedBox.centreX / projW) * 100}%`,
            top: `${(selectedBox.centreY / projH) * 100}%`,
            width: `${(selectedBox.width / projW) * 100}%`,
            height: `${(selectedBox.height / projH) * 100}%`,
            transform: `translate(-50%, -50%) rotate(${selectedBox.rotation}deg)`,
          }}
          onPointerDown={(event) => startDrag(selectedClip, 'move', event)}
          onDoubleClick={handleStageDoubleClick}
        >
          {/* Top rotation stem + knob */}
          <div className="edgizmo__rotstem" aria-hidden="true" />
          <button
            type="button"
            className="edgizmo__handle edgizmo__handle--rotate"
            aria-label="Rotate clip"
            title="Drag to rotate (Shift snaps 15°)"
            onPointerDown={(event) => startDrag(selectedClip, 'rotate', event)}
          />

          {/* 4 corner + 4 edge scale handles */}
          {SCALE_HANDLES.map((handle) => (
            <button
              key={handle.id}
              type="button"
              className={`edgizmo__handle edgizmo__handle--${handle.id}`}
              style={{
                left: `${handle.leftPct}%`,
                top: `${handle.topPct}%`,
                cursor: handle.cursor,
              }}
              aria-label={handle.label}
              title="Drag to scale"
              onPointerDown={(event) => startDrag(selectedClip, handle.id, event)}
            />
          ))}

          {dragState && dragState.clipId === selectedClip.id ? (
            <span className="edgizmo__readout t-mono" aria-hidden="true">
              {`${Math.round(dragState.transform.x)}, ${Math.round(dragState.transform.y)} · ${Math.round(dragState.transform.scale * 100)}% · ${Math.round(dragState.transform.rotation)}°`}
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Inline floating text editor */}
      {editing && editingClip && editingBox ? (
        <div
          className="edgizmo__textedit"
          style={{
            left: `${(editingBox.centreX / projW) * 100}%`,
            top: `${(editingBox.centreY / projH) * 100}%`,
          }}
          onPointerDown={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          <textarea
            ref={editorRef}
            className="edgizmo__textarea"
            aria-label="Edit text inline"
            value={editing.value}
            rows={Math.max(1, Math.min(5, editing.value.split('\n').length))}
            onChange={(e) => setEditing((cur) => (cur ? { ...cur, value: e.target.value } : null))}
            onBlur={commitInlineText}
            onKeyDown={handleEditorKeyDown}
          />
          <span className="edgizmo__texthint t-mono">Enter to apply · Shift+Enter newline · Esc cancel</span>
        </div>
      ) : null}
    </div>
  );
}
