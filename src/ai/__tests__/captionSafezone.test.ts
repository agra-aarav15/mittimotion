import { describe, expect, it } from 'vitest';
import {
  CAPTION_HYSTERESIS_PX,
  CAPTION_PLACEMENT_LADDER,
  DEFAULT_CAPTION_HEIGHT_PX,
  PLATFORM_CHROME,
  captionSafeArea,
  chooseCaptionPlacement,
  rectsOverlap,
} from '../captions/safezone';
import type { Rect } from '../captions/safezone';

const VERTICAL = { width: 1080, height: 1920 };

/** Head box with the chin at 980px. */
const HEAD: Rect = { x: 340, y: 500, width: 400, height: 480 };
/** Same head, pushed down so the chin sits under the bottom chrome. */
const LOW_HEAD: Rect = { x: 340, y: 1000, width: 400, height: 480 };
/** Head and shoulders filling the frame: no room above or below. */
const HUGE_SUBJECT: Rect = { x: 0, y: 150, width: 1080, height: 1500 };

describe('platform chrome table', () => {
  it('reserves the measured strips for every platform', () => {
    expect(PLATFORM_CHROME.reels).toMatchObject({ top: 220, bottom: 420, right: 130 });
    expect(PLATFORM_CHROME.instagram).toMatchObject({ top: 220, bottom: 420, right: 130 });
    expect(PLATFORM_CHROME.tiktok).toMatchObject({ top: 160, bottom: 480, right: 150 });
    expect(PLATFORM_CHROME.shorts).toMatchObject({ top: 140, bottom: 380, right: 140 });
  });

  it('turns chrome into the caption-safe rectangle', () => {
    expect(captionSafeArea(VERTICAL, 'reels')).toEqual({ x: 0, y: 220, width: 950, height: 1280 });
    expect(captionSafeArea(VERTICAL, 'instagram')).toEqual({ x: 0, y: 220, width: 950, height: 1280 });
    expect(captionSafeArea(VERTICAL, 'tiktok')).toEqual({ x: 0, y: 160, width: 930, height: 1280 });
    expect(captionSafeArea(VERTICAL, 'shorts')).toEqual({ x: 0, y: 140, width: 940, height: 1400 });
  });

  it('defaults to reels when no platform is given', () => {
    expect(chooseCaptionPlacement({ frame: VERTICAL, subject: HEAD }).platform).toBe('reels');
  });
});

describe('caption placement ladder', () => {
  it('tries below the chin, then above the head, then just under the mouth', () => {
    expect(CAPTION_PLACEMENT_LADDER.map((band) => band.id)).toEqual(['below-chin', 'above-head', 'lower-face']);
    expect(CAPTION_PLACEMENT_LADDER.map((band) => band.rank)).toEqual([1, 2, 3]);
  });

  it('places the caption below the chin when there is room', () => {
    const placement = chooseCaptionPlacement({ frame: VERTICAL, subject: HEAD });
    expect(placement.band).toBe('below-chin');
    expect(placement.bandRank).toBe(1);
    expect(placement.rect).toEqual({ x: 48, y: 1004, width: 854, height: DEFAULT_CAPTION_HEIGHT_PX });
    expect(placement.held).toBe(false);
    expect(placement.switched).toBe(false);
    expect(placement.reason).toContain('below the chin at y 1004px');
    expect(placement.reason).toContain('rank 1 of 3');
  });

  it('moves above the head when the chin is under the bottom chrome', () => {
    const placement = chooseCaptionPlacement({ frame: VERTICAL, subject: LOW_HEAD });
    expect(placement.band).toBe('above-head');
    expect(placement.bandRank).toBe(2);
    expect(placement.rect.y).toBe(856);
    expect(placement.reason).toContain('skipped below the chin (outside the safe area)');
  });

  it('falls back to just under the mouth when neither head band fits', () => {
    const placement = chooseCaptionPlacement({ frame: VERTICAL, subject: HUGE_SUBJECT });
    expect(placement.band).toBe('lower-face');
    expect(placement.bandRank).toBe(3);
    expect(placement.rect.y).toBe(1332);
  });

  it('without a subject box sits in the lower third', () => {
    const placement = chooseCaptionPlacement({ frame: VERTICAL });
    expect(placement.band).toBe('below-chin');
    expect(placement.rect.y).toBe(1090);
    expect(placement.reason).toContain('rank 1 of 3');
  });

  it('honours a custom caption height', () => {
    const placement = chooseCaptionPlacement({ frame: VERTICAL, subject: HEAD, captionHeight: 60 });
    expect(placement.rect).toEqual({ x: 48, y: 1004, width: 854, height: 60 });
  });
});

describe('caption card clashes', () => {
  it('skips a band covered by an overlay card', () => {
    const card: Rect = { x: 0, y: 990, width: 1080, height: 200 };
    const placement = chooseCaptionPlacement({ frame: VERTICAL, subject: HEAD, cards: [card] });
    expect(placement.band).toBe('above-head');
    expect(placement.reason).toContain('skipped below the chin (card)');
    expect(rectsOverlap(placement.rect, card)).toBe(false);
  });

  it('pins the caption inside the safe area when every band is blocked', () => {
    const card: Rect = { x: 0, y: 1200, width: 1080, height: 720 };
    const placement = chooseCaptionPlacement({ frame: VERTICAL, subject: HUGE_SUBJECT, cards: [card] });
    expect(placement.band).toBe('lower-face');
    expect(placement.rect.y).toBe(1380);
    expect(placement.reason).toContain('pinned inside the safe area');
  });
});

describe('caption hysteresis', () => {
  it('uses a 70px dead band', () => {
    expect(CAPTION_HYSTERESIS_PX).toBe(70);
  });

  it('keeps the previous rect for a drift under 70px', () => {
    const previous = chooseCaptionPlacement({ frame: VERTICAL, subject: HEAD });
    const drifted = chooseCaptionPlacement({
      frame: VERTICAL,
      subject: { ...HEAD, y: HEAD.y + 60 },
      previous,
    });
    expect(drifted.band).toBe('below-chin');
    expect(drifted.rect.y).toBe(previous.rect.y);
    expect(drifted.held).toBe(true);
    expect(drifted.switched).toBe(false);
    expect(drifted.reason).toContain('held from the previous frame');
  });

  it('re-places once the subject moves more than 70px', () => {
    const previous = chooseCaptionPlacement({ frame: VERTICAL, subject: HEAD });
    const moved = chooseCaptionPlacement({
      frame: VERTICAL,
      subject: { ...HEAD, y: HEAD.y + 120 },
      previous,
    });
    expect(moved.band).toBe('below-chin');
    expect(moved.rect.y).toBe(1124);
    expect(moved.held).toBe(false);
    expect(moved.switched).toBe(false);
  });

  it('switches bands when the previous band stops fitting', () => {
    const previous = chooseCaptionPlacement({ frame: VERTICAL, subject: HEAD });
    const moved = chooseCaptionPlacement({ frame: VERTICAL, subject: LOW_HEAD, previous });
    expect(moved.band).toBe('above-head');
    expect(moved.held).toBe(false);
    expect(moved.switched).toBe(true);
  });

  it('drops the held rect when a new card covers it', () => {
    const previous = chooseCaptionPlacement({ frame: VERTICAL, subject: HEAD });
    const card: Rect = { x: 0, y: 950, width: 1080, height: 250 };
    const covered = chooseCaptionPlacement({
      frame: VERTICAL,
      subject: { ...HEAD, y: HEAD.y + 20 },
      cards: [card],
      previous,
    });
    expect(covered.held).toBe(false);
    expect(covered.band).toBe('above-head');
    expect(covered.switched).toBe(true);
  });
});

describe('platform-aware placement', () => {
  it('keeps the rect clear of the wider tiktok right rail', () => {
    const placement = chooseCaptionPlacement({ frame: VERTICAL, platform: 'tiktok', subject: HEAD });
    expect(placement.band).toBe('below-chin');
    expect(placement.chrome).toEqual({ top: 160, bottom: 480, right: 150 });
    expect(placement.safeArea).toEqual({ x: 0, y: 160, width: 930, height: 1280 });
    expect(placement.rect).toEqual({ x: 48, y: 1004, width: 834, height: DEFAULT_CAPTION_HEIGHT_PX });
  });
});