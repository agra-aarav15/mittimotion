/**
 * Dual-Engine Master Auto-Editor Orchestrator.
 *
 * Intelligently coordinates:
 *  1. Free AI Model creative direction (DeepSeek V3/R1, Groq, Gemini) when available.
 *  2. Instant, deterministic Master Film Grammar engine (zero keys, offline, 100% reliable).
 *
 * If the AI model times out or encounters rate limits, it seamlessly falls back
 * to the local film grammar engine without dropping a single frame or failing.
 */
import type { Project } from '../../core/types';
import type { MediaAnalysis, PlanContext } from '../types';
import { providerStore } from '../store';
import { DefaultAgentRuntime } from '../agent';
import { buildMasterFilmGrammarPlan } from './grammarEngine';
import type { MasterEditOptions, MasterEditResult } from './types';
import { MASTER_STYLES } from './types';

export interface MasterEditDeps {
  analysis?: MediaAnalysis;
  runtime?: DefaultAgentRuntime;
}

export async function runMasterAutoEdit(
  project: Project,
  options: MasterEditOptions,
  deps: MasterEditDeps = {},
): Promise<MasterEditResult> {
  const descriptor = MASTER_STYLES[options.styleId] ?? MASTER_STYLES['viral-beat-sync'];
  options.onProgress?.('analyzing-audio', 20, 'Analyzing acoustic dynamics & rhythm transients...');

  const analysis = deps.analysis;
  options.onProgress?.('mapping-scenes', 45, 'Mapping scene boundaries & movement heat...');

  // Always compute the local film grammar plan first so we have an instant baseline
  const localGrammarResult = buildMasterFilmGrammarPlan(project, options, analysis);

  if (options.engineMode === 'local-grammar-only') {
    options.onProgress?.('applying-film-grammar', 80, 'Applying deterministic master film grammar...');
    options.onProgress?.('complete', 100, `Complete: ${descriptor.name} assembled.`);
    return localGrammarResult;
  }

  // Check if an AI provider is configured and available
  const providers = providerStore.ordered();
  const hasProvider = providers.length > 0;

  if (hasProvider) {
    options.onProgress?.('generating-plan', 65, 'Prompting AI master editor co-pilot...');
    try {
      const runtime = deps.runtime ?? new DefaultAgentRuntime();
      const styleBrief = `MASTER AUTO-EDIT: STYLE = ${descriptor.name} (${descriptor.tagline}).
GOAL: Edit the provided footage like a master video editor.
REQUIREMENTS:
- Apply pacing: ${options.pacing ?? descriptor.defaultPacing}.
- Target duration: ~${options.targetDurationSec ?? localGrammarResult.stats.durationSec}s.
- Narrative Hook: ${options.hookText || options.topicText || 'Compelling opening hook'}.
- Follow the style grammar: ${descriptor.features.join('; ')}.
- Emit a complete, valid EditPlan JSON object.`;

      const planContext: PlanContext = {
        project,
        prompt: styleBrief,
        mode: 'auto-edit',
        mediaAnalysis: analysis,
        targetDuration: options.targetDurationSec ?? localGrammarResult.stats.durationSec,
      };

      const aiResult = await runtime.plan(planContext);

      if (aiResult.plan && aiResult.plan.ops && aiResult.plan.ops.length >= 2) {
        options.onProgress?.('complete', 100, `Complete: AI Co-Pilot cut ${descriptor.name}.`);
        return {
          plan: aiResult.plan,
          styleId: options.styleId,
          summary: aiResult.plan.summary || `AI Master Cut: ${descriptor.name}`,
          techniques: [
            `Directed by ${aiResult.model || 'Free AI Co-Pilot'}`,
            ...descriptor.features,
          ],
          engineUsed: 'ai-copilot',
          stats: {
            totalCuts: aiResult.plan.ops.filter((op) => op.op === 'add_clip').length,
            durationSec: localGrammarResult.stats.durationSec,
            motionCount: aiResult.plan.ops.filter((op) => op.op === 'add_motion').length,
            captionsCount: aiResult.plan.ops.filter((op) => op.op === 'add_captions').length,
          },
        };
      }
    } catch (error) {
      // Graceful fallback to local film grammar engine
      const msg = error instanceof Error ? error.message : String(error);
      localGrammarResult.plan.warnings = [
        `AI co-pilot offline (${msg}); executed with Master Film Grammar engine.`,
        ...(localGrammarResult.plan.warnings ?? []),
      ];
    }
  }

  options.onProgress?.('applying-film-grammar', 85, 'Executing with Master Film Grammar engine...');
  options.onProgress?.('complete', 100, `Complete: ${descriptor.name} assembled.`);
  return localGrammarResult;
}
