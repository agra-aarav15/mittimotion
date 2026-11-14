/**
 * Instruction parsing: turn what the user typed into constraints.
 *
 * This is deliberately model-free and heuristic. It is the cheapest, most
 * reliable part of AutoCut: "cut me a 90 second reel" must mean 90 seconds even
 * when the model is down, retrying, or creatively inclined.
 *
 * Everything is best-effort. An unrecognised instruction still produces usable
 * constraints (captions off, no forced duration) so the model sees the raw text.
 */
import type { AutoCutConstraints } from './types';

const DURATION_UNIT_SEC: Record<string, number> = {
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  m: 60,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
};

/** Words that mean "make it shorter/or longer" rather than a hard duration. */
const APPROXIMATE_PREFIXES = ['about', 'around', 'roughly', 'approximately', 'like', 'maybe', '~'];

function toSeconds(value: string, unit: string): number | undefined {
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  const multiplier = DURATION_UNIT_SEC[unit.toLowerCase().replace(/s$/, '')] ?? DURATION_UNIT_SEC[unit.toLowerCase()];
  if (!multiplier) return undefined;
  const seconds = amount * multiplier;
  if (seconds < 3 || seconds > 3600) return undefined;
  return Math.round(seconds);
}

/**
 * Find a target duration in the instruction.
 *
 * Handles "60s", "60 s", "one minute", "1.5 minutes", "a 90-second reel",
 * "under two minutes", "about 2 min". Returns seconds, or undefined.
 */
export function parseDuration(instruction: string): number | undefined {
  const text = instruction.toLowerCase();

  // Digits with a unit: "60s", "90 seconds", "1.5 minutes", "60-sec".
  const numeric = /(\d+(?:\.\d+)?)\s*[- ]?\s*(seconds?|secs?|s|minutes?|mins?|m)\b/.exec(text);
  if (numeric) {
    const seconds = toSeconds(numeric[1], numeric[2]);
    if (seconds !== undefined) return seconds;
  }

  // Spelled-out counts: "one minute", "two and a half minutes", "thirty seconds".
  const words: Record<string, number> = {
    one: 1,
    two: 2,
    three: 3,
    four: 4,
    five: 5,
    six: 6,
    seven: 7,
    eight: 8,
    nine: 9,
    ten: 10,
    fifteen: 15,
    twenty: 20,
    thirty: 30,
    forty: 40,
    fifty: 50,
    sixty: 60,
    ninety: 90,
  };
  const spelled = /\b(one|two|three|four|five|six|seven|eight|nine|ten|fifteen|twenty|thirty|forty|fifty|sixty|ninety)\b\s*[- ]?\s*(seconds?|secs?|minutes?|mins?)\b/.exec(
    text,
  );
  if (spelled) {
    const seconds = toSeconds(String(words[spelled[1]] ?? 0), spelled[2]);
    if (seconds !== undefined) return seconds;
  }

  // "a minute", "an hour" — treat as 60s only for the minute case.
  if (/\b(a|an)\s+minute\b/.test(text)) return 60;

  // "half a minute" / "half a minute" style
  if (/half\s+a\s+minute/.test(text)) return 30;

  // "1:30" or "01:30" timestamps used as a length
  const clock = /\b(\d{1,2}):([0-5]\d)\b/.exec(text);
  if (clock) {
    const minutes = Number.parseInt(clock[1], 10);
    const seconds = Number.parseInt(clock[2], 10);
    const total = minutes * 60 + seconds;
    if (total >= 3) return total;
  }

  return undefined;
}

/** True when the duration was hedged ("about 60s") rather than exact. */
export function isApproximateDuration(instruction: string): boolean {
  const text = instruction.toLowerCase();
  return APPROXIMATE_PREFIXES.some((prefix) => text.includes(`${prefix} `)) || /\b(under|up to|max)\b/.test(text);
}

const STYLE_RULES: { style: NonNullable<AutoCutConstraints['style']>; patterns: RegExp[] }[] = [
  {
    style: 'punchy',
    patterns: [/\bpunchy\b/, /\bhigh[- ]energy\b/, /\bfast[- ]paced\b/, /\bhype\b/, /\bshort\b/, /\btiktok\b/, /\breels?\b/, /\bviral\b/],
  },
  {
    style: 'cinematic',
    patterns: [/\bcinematic\b/, /\bfilm(ic)?\b/, /\bmoody\b/, /\bepic\b/, /\btrailer\b/, /\bwide shots?\b/],
  },
  {
    style: 'talking-head',
    patterns: [/\btalking head\b/, /\binterview\b/, /\bpodcast\b/, /\bspeaking\b/, /\bdialog(ue)?\b/, /\btalking\b/],
  },
  {
    style: 'documentary',
    patterns: [/\bdocumentary\b/, /\bstory\b/, /\bnarrative\b/, /\bcalm\b/, /\bslow\b/],
  },
];

export function parseStyle(instruction: string): NonNullable<AutoCutConstraints['style']> {
  const text = instruction.toLowerCase();
  for (const rule of STYLE_RULES) {
    if (rule.patterns.some((pattern) => pattern.test(text))) return rule.style;
  }
  return 'unknown';
}

export function parseAspect(instruction: string): AutoCutConstraints['aspect'] {
  const text = instruction.toLowerCase();
  if (/\b9:16\b|\bvertical\b|\bportrait\b|\breels?\b|\btiktok\b|\bshorts\b/.test(text)) return '9:16';
  if (/\b1:1\b|\bsquare\b/.test(text)) return '1:1';
  if (/\b16:9\b|\blandscape\b|\bwidescreen\b/.test(text)) return '16:9';
  return undefined;
}

export function parseCaptions(instruction: string): boolean {
  const text = instruction.toLowerCase();
  // Explicit off wins: "no captions", "without subtitles".
  if (/\b(no|without|skip|remove)\b[^.]{0,24}\b(captions?|subtitles?|subs)\b/.test(text)) return false;
  return /\b(captions?|subtitles?|subs|transcribe)\b/.test(text);
}

/**
 * Parse an instruction into constraints. Pure: same input, same output.
 * `request` values win over anything inferred (the UI fields are explicit).
 */
export function parseInstruction(
  instruction: string,
  request: { targetDurationSec?: number; styleHint?: string; captions?: boolean; aspect?: AutoCutConstraints['aspect'] } = {},
): AutoCutConstraints {
  const trimmed = instruction.trim();
  const style = parseStyle(request.styleHint ? `${trimmed} ${request.styleHint}` : trimmed);
  const constraints: AutoCutConstraints = {
    captions: request.captions ?? parseCaptions(trimmed),
    style,
    instruction: trimmed,
  };
  const duration = request.targetDurationSec ?? parseDuration(trimmed);
  if (duration !== undefined) constraints.targetDurationSec = duration;
  const aspect = request.aspect ?? parseAspect(trimmed);
  if (aspect !== undefined) constraints.aspect = aspect;
  return constraints;
}

/** One-line restatement of what was understood, for the review panel. */
export function describeConstraints(constraints: AutoCutConstraints): string {
  const parts: string[] = [];
  parts.push(constraints.targetDurationSec ? `About ${constraints.targetDurationSec}s long` : 'Length chosen by the model');
  if (constraints.style && constraints.style !== 'unknown') parts.push(`${constraints.style} pacing`);
  if (constraints.aspect) parts.push(`${constraints.aspect} frame`);
  if (constraints.captions) parts.push('captions on');
  return parts.join(' · ');
}