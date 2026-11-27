/**
 * Caption safe zones for vertical short-form video.
 *
 * Every platform burns its own UI over the frame: a title block at the top, a
 * description block plus scrubber at the bottom, and an action rail on the
 * right. Captions placed in those strips look fine in the editor and are
 * covered in the app, so placement only ever uses the chrome-free rectangle.
 *
 * Pure geometry: the caller passes a frame size and, when it has one, a subject
 * box (head or head-and-shoulders) from any detector. No face detection happens
 * here, which keeps the module offline and testable.
 *
 * Placement is a ladder, tried in order: below the chin, above the head, then
 * just under the mouth. The first rung that fits the safe area and clears any
 * overlay cards wins. A 70px hysteresis keeps a drifting subject from making the
 * caption hop between frames.
 */

export type PlatformId = 'reels' | 'instagram' | 'tiktok' | 'shorts';

export interface PlatformChrome {
  id: PlatformId;
  label: string;
  /** px of app chrome pinned to the top of the frame */
  top: number;
  /** px of app chrome pinned to the bottom of the frame */
  bottom: number;
  /** px of app chrome pinned to the right edge (action rail) */
  right: number;
}

/**
 * Measured against a 1080x1920 export; platforms keep these strips reserved at
 * any scale because their UI is drawn in device-independent points.
 */
export const PLATFORM_CHROME: Record<PlatformId, PlatformChrome> = {
  reels: { id: 'reels', label: 'Reels', top: 220, bottom: 420, right: 130 },
  instagram: { id: 'instagram', label: 'Instagram', top: 220, bottom: 420, right: 130 },
  tiktok: { id: 'tiktok', label: 'TikTok', top: 160, bottom: 480, right: 150 },
  shorts: { id: 'shorts', label: 'Shorts', top: 140, bottom: 380, right: 140 },
};

export interface FrameSize {
  width: number;
  height: number;
}

/** Frame-pixel rectangle; x/y are the top-left corner. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CaptionBandId = 'below-chin' | 'above-head' | 'lower-face';

export interface CaptionBand {
  id: CaptionBandId;
  /** 1 is preferred, 3 is the last resort */
  rank: 1 | 2 | 3;
  label: string;
}

export const CAPTION_PLACEMENT_LADDER: readonly CaptionBand[] = [
  { id: 'below-chin', rank: 1, label: 'Below the chin' },
  { id: 'above-head', rank: 2, label: 'Above the head' },
  { id: 'lower-face', rank: 3, label: 'Just under the mouth' },
];

/** The caption may not move less than this without a reason; 70px reads as a hop. */
export const CAPTION_HYSTERESIS_PX = 70;
/** Space between the subject edge and the caption block. */
export const CAPTION_GAP_PX = 24;
/** Tighter gap for the lower-face fallback: it already sits on the face. */
export const MOUTH_FALLBACK_GAP_PX = 12;
export const CAPTION_SIDE_PADDING_PX = 48;
export const DEFAULT_CAPTION_HEIGHT_PX = 120;
/** Where the mouth sits inside a head box, as a share of its height. */
export const MOUTH_RATIO = 0.78;
/** Without a subject box captions sit below this share of the safe area. */
export const SUBJECTLESS_ANCHOR_RATIO = 0.68;

export interface CaptionPlacementInput {
  frame: FrameSize;
  /** Platform chrome to respect (default reels). */
  platform?: PlatformId;
  /** Subject box in frame pixels; optional, no detection required. */
  subject?: Rect | null;
  /** Overlay cards the caption must not sit on (title card, product card, ...). */
  cards?: readonly Rect[];
  captionHeight?: number;
  /** Placement from the previous frame, for hysteresis. */
  previous?: CaptionPlacement | null;
}

export interface CaptionPlacement {
  band: CaptionBandId;
  bandRank: 1 | 2 | 3;
  bandLabel: string;
  /** The caption block, in frame pixels. */
  rect: Rect;
  platform: PlatformId;
  chrome: { top: number; bottom: number; right: number };
  /** Chrome-free rectangle the caption was chosen inside. */
  safeArea: Rect;
  /** true when the previous rect was kept instead of the newly computed one */
  held: boolean;
  /** true when the band changed since the previous frame */
  switched: boolean;
  /** one line explaining the pick */
  reason: string;
}

export function captionSafeArea(frame: FrameSize, platform: PlatformId = 'reels'): Rect {
  const chrome = PLATFORM_CHROME[platform] ?? PLATFORM_CHROME.reels;
  return {
    x: 0,
    y: chrome.top,
    width: Math.max(0, Math.round(frame.width) - chrome.right),
    height: Math.max(0, Math.round(frame.height) - chrome.top - chrome.bottom),
  };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function isInsideSafeArea(rect: Rect, safeArea: Rect): boolean {
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.x >= safeArea.x &&
    rect.x + rect.width <= safeArea.x + safeArea.width &&
    rect.y >= safeArea.y &&
    rect.y + rect.height <= safeArea.y + safeArea.height
  );
}

function clearsCards(rect: Rect, cards: readonly Rect[]): boolean {
  return !cards.some((card) => rectsOverlap(rect, card));
}

function fits(rect: Rect | null, safeArea: Rect, cards: readonly Rect[]): rect is Rect {
  if (!rect) return false;
  return isInsideSafeArea(rect, safeArea) && clearsCards(rect, cards);
}

function bandById(id: CaptionBandId): CaptionBand {
  return CAPTION_PLACEMENT_LADDER.find((band) => band.id === id) ?? CAPTION_PLACEMENT_LADDER[0];
}

function normaliseRect(rect: Rect): Rect {
  return {
    x: Math.round(Number.isFinite(rect.x) ? rect.x : 0),
    y: Math.round(Number.isFinite(rect.y) ? rect.y : 0),
    width: Math.max(0, Math.round(Number.isFinite(rect.width) ? rect.width : 0)),
    height: Math.max(0, Math.round(Number.isFinite(rect.height) ? rect.height : 0)),
  };
}

/** Caption rect for one rung of the ladder, or null when the rung cannot apply. */
function bandRect(
  safeArea: Rect,
  captionHeight: number,
  band: CaptionBandId,
  subject: Rect | null,
): Rect | null {
  const width = safeArea.width - CAPTION_SIDE_PADDING_PX * 2;
  if (width <= 0) return null;

  let y: number;
  if (band === 'below-chin') {
    y = subject
      ? subject.y + subject.height + CAPTION_GAP_PX
      : safeArea.y + Math.round(safeArea.height * SUBJECTLESS_ANCHOR_RATIO);
  } else if (band === 'above-head') {
    if (!subject) return null;
    y = subject.y - CAPTION_GAP_PX - captionHeight;
  } else {
    if (!subject) return null;
    // Just under the mouth: low enough to read, high enough to stay on the face.
    y = subject.y + Math.round(subject.height * MOUTH_RATIO) + MOUTH_FALLBACK_GAP_PX;
  }

  return { x: Math.round(safeArea.x + CAPTION_SIDE_PADDING_PX), y: Math.round(y), width, height: captionHeight };
}

/**
 * Pick the caption band and rect for one frame. Deterministic: the same input
 * always returns the same placement, and the reason names the rung and any rung
 * skipped because of a card or the frame edge.
 */
export function chooseCaptionPlacement(input: CaptionPlacementInput): CaptionPlacement {
  const platform = input.platform ?? 'reels';
  const chrome = PLATFORM_CHROME[platform] ?? PLATFORM_CHROME.reels;
  const frame: FrameSize = {
    width: Math.max(1, Math.round(input.frame.width)),
    height: Math.max(1, Math.round(input.frame.height)),
  };
  const safeArea = captionSafeArea(frame, platform);
  const captionHeight = Math.max(1, Math.round(input.captionHeight ?? DEFAULT_CAPTION_HEIGHT_PX));
  const subject = input.subject ?? null;
  const cards = input.cards ?? [];
  const previous = input.previous ?? null;

  const skipped: string[] = [];
  let chosen: { band: CaptionBand; rect: Rect } | null = null;
  for (const band of CAPTION_PLACEMENT_LADDER) {
    const rect = bandRect(safeArea, captionHeight, band.id, subject);
    if (!rect) {
      skipped.push(`${band.label.toLowerCase()} (needs a subject box)`);
      continue;
    }
    if (fits(rect, safeArea, cards)) {
      chosen = { band, rect };
      break;
    }
    skipped.push(
      isInsideSafeArea(rect, safeArea)
        ? `${band.label.toLowerCase()} (card)`
        : `${band.label.toLowerCase()} (outside the safe area)`,
    );
  }

  let band: CaptionBand;
  let rect: Rect;
  let held = false;
  let reason: string;

  if (!chosen) {
    // Nothing is clear. Keeping the caption inside the safe area beats letting
    // the app chrome cover it, even if it has to sit over the subject.
    band = CAPTION_PLACEMENT_LADDER[CAPTION_PLACEMENT_LADDER.length - 1];
    const height = Math.min(captionHeight, safeArea.height);
    rect = {
      x: safeArea.x + CAPTION_SIDE_PADDING_PX,
      y: safeArea.y + Math.max(0, safeArea.height - height),
      width: Math.max(0, safeArea.width - CAPTION_SIDE_PADDING_PX * 2),
      height,
    };
    reason = 'no band clears the chrome and cards; pinned inside the safe area';
  } else {
    band = chosen.band;
    rect = chosen.rect;

    if (previous) {
      const previousRect = normaliseRect(previous.rect);
      const previousBand = bandById(previous.band);
      const previousBandRect = bandRect(safeArea, captionHeight, previousBand.id, subject);
      // Hysteresis: a subject that drifts a little must not make the caption hop.
      // Keep the previous rect while it is still legal and within 70px of the
      // freshly computed one; a larger move (or a new card) re-places.
      if (
        previousBandRect !== null &&
        fits(previousBandRect, safeArea, cards) &&
        fits(previousRect, safeArea, cards) &&
        Math.abs(rect.y - previousRect.y) <= CAPTION_HYSTERESIS_PX
      ) {
        held = true;
        band = previousBand;
        rect = previousRect;
      }
    }

    const parts = [`${band.label.toLowerCase()} at y ${rect.y}px`, `rank ${band.rank} of 3`];
    if (skipped.length > 0) parts.push(`skipped ${skipped.join(', ')}`);
    if (held) parts.push('held from the previous frame');
    reason = parts.join('; ');
  }

  return {
    band: band.id,
    bandRank: band.rank,
    bandLabel: band.label,
    rect,
    platform,
    chrome: { top: chrome.top, bottom: chrome.bottom, right: chrome.right },
    safeArea,
    held,
    switched: previous !== null && band.id !== previous.band,
    reason,
  };
}