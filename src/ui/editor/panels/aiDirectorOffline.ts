/**
 * Offline Film Grammar planner for `AiDirectorPanel`.
 *
 * When no LLM/CLI provider is configured the AI Director must still be useful:
 * this helper turns a plain-language prompt into a real, schema-valid `EditPlan`
 * using only the local engines — no network, no API key, no audio decode unless
 * the caller asks for it. It never throws: any engine failure degrades to a
 * valid empty plan with an honest note.
 */
import type { EditPlan, Project } from '@/core/types';
import { parseEditPlan } from '@/core/schema';
import { parseDuration, parseStyle } from '@/ai/autocut/instruction';
import { matchVibe } from '@/core/catalog/vibes';
import type { VibeMatch } from '@/core/catalog/types';
import { runMasterAutoEdit, type MasterEditStyleId } from '@/ai/masterEdit';

export interface OfflineDirectorOptions {
  /**
   * Decode local audio for real beat onsets and silence runs.
   * Defaults to `false`: the offline path stays instant and needs no media bytes.
   */
  analyze?: boolean;
}

export interface OfflineDirectorResult {
  plan: EditPlan;
  summary: string;
  beats: number[];
  styleId: string;
  notes: string[];
}

/** Shown in the panel whenever the plan was built without an AI model. */
export const OFFLINE_DIRECTOR_NOTE =
  'Built offline with local Film Grammar (connect an AI model in Settings for open-ended LLM planning).';

function emptyPlan(summary: string, note?: string): EditPlan {
  const plan: EditPlan = { planVersion: 1, summary, ops: [] };
  if (note) plan.warnings = [note];
  return plan;
}

/**
 * Pick a master style deterministically from the instruction.
 *
 * `parseStyle` reads the explicit pacing words ("punchy", "cinematic",
 * "talking head", "documentary"); a matched vibe is the fallback signal so
 * "dreamy travel film" still lands somewhere sensible.
 */
function chooseStyle(text: string, matched: VibeMatch | null): MasterEditStyleId {
  // "hype cut" / "trailer" is the hype montage, not the beat-sync reel.
  if (/\bhype\b|\btrailer\b/.test(text.toLowerCase())) return 'hype-trailer';
  const style = parseStyle(text);
  if (style === 'talking-head') return 'talking-head-jump';
  if (style === 'documentary') return 'cinematic-documentary';
  if (style === 'cinematic') {
    return /\btrailer\b|\bhype\b|\bepic\b/.test(text.toLowerCase()) ? 'hype-trailer' : 'cinematic-documentary';
  }
  if (style === 'punchy') return 'viral-beat-sync';
  if (matched?.vibe.pacing.beatSync === true) return 'viral-beat-sync';
  if (matched && matched.vibe.pacing.cutMax <= 2.5) return 'viral-beat-sync';
  return 'cinematic-documentary';
}

/**
 * Build a real edit plan with the local Film Grammar engine.
 *
 * Resolves for empty projects too (an empty-but-valid plan), and never rejects.
 */
export async function planOfflineDirector(
  project: Project,
  prompt: string,
  options: OfflineDirectorOptions = {},
): Promise<OfflineDirectorResult> {
  const text = typeof prompt === 'string' ? prompt : '';
  const analyze = options.analyze === true;

  try {
    const hasVisualMedia = project.media.some(
      (asset) => (asset.kind === 'video' && asset.duration > 0.5) || asset.kind === 'image',
    );
    if (!hasVisualMedia) {
      return {
        plan: emptyPlan('Nothing to assemble yet — import video or photo footage first.'),
        summary: 'No footage in the media bin.',
        beats: [],
        styleId: 'viral-beat-sync',
        notes: ['The media bin has no video or photo assets, so the local Film Grammar has nothing to cut.'],
      };
    }

    const matched = matchVibe(text);
    const styleId = chooseStyle(text, matched);
    const targetDurationSec = parseDuration(text);
    // A quoted title in the prompt (make a 20s hype cut titled "Summer Drop")
    // becomes the caption headline script. Without one, the style's headline
    // lines carry the caption track so the assembly always ships captions.
    const quoted = /["“']([^"”']{2,80})["”']/.exec(text)?.[1]?.trim();
    // Captions are on by default; only an explicit "no captions" turns them off.
    const captionsOff = /\b(no|without|skip|remove)\b[^.]{0,24}\b(captions?|subtitles?|subs)\b/.test(
      text.toLowerCase(),
    );

    const result = await runMasterAutoEdit(
      project,
      {
        styleId,
        engineMode: 'local-grammar-only',
        enableCaptions: !captionsOff,
        ...(targetDurationSec !== undefined ? { targetDurationSec } : {}),
        ...(quoted ? { hookText: quoted, captionScript: quoted } : matched ? { hookText: matched.vibe.name } : {}),
      },
      { analyze },
    );

    const beats = result.beats ?? [];
    const notes: string[] = [];
    if (analyze) {
      notes.push(
        beats.length > 0
          ? `Local audio analysis found ${beats.length} beat onsets.`
          : 'Local audio analysis found no beat onsets; pacing stayed even.',
      );
    }
    notes.push(OFFLINE_DIRECTOR_NOTE);
    notes.push(...(result.plan.warnings ?? []));

    const checked = parseEditPlan(result.plan);
    if (!checked.ok) {
      return {
        plan: emptyPlan('The local Film Grammar could not build a valid plan for this project.'),
        summary: 'No valid offline plan.',
        beats,
        styleId,
        notes: [...notes, ...checked.issues],
      };
    }

    return {
      plan: checked.plan,
      summary: result.summary || checked.plan.summary,
      beats,
      styleId,
      notes,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      plan: emptyPlan('The local Film Grammar could not plan this edit.'),
      summary: 'Offline planning failed.',
      beats: [],
      styleId: 'viral-beat-sync',
      notes: [`Local Film Grammar error: ${message}`],
    };
  }
}
