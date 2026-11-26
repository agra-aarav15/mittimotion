/**
 * AI-facing motion catalog.
 *
 * The planner prompt should not scrape TypeScript: it reads this compact,
 * deterministic catalogue of template ids, categories, descriptions, duration
 * ranges and typed params. `getMotionCatalogSummary()` returns the contract
 * shape from src/motion/types.ts for programmatic consumers.
 */
import type {
  MotionCategory,
  MotionParam,
  MotionTemplate,
  MotionTemplateSummary,
} from './types';
import { motionRegistry, type MotionTemplateRegistry } from './registry';
import { CUSTOM_COMPONENT_TEMPLATE_ID, CUSTOM_SCENE_TEMPLATE_ID, CUSTOM_SCRIPT_TEMPLATE_ID } from '../core/types';

/**
 * Template ids that are *engines*, not browsable presets.
 *
 * `custom-scene-dsl`, `custom-code-script` and `custom-component-svg` only render
 * when the clip carries its own generated payload (`sceneSpec` / `scriptModule` /
 * `componentHtml`), so adding one from the Motion template picker would insert an
 * empty graphic. They stay in the registry — the compositor, the exporter and the
 * AI prompt must be able to address them — but the studio picker (and the
 * AI-facing browse catalog) hides them: the AI Reel Studio and Code Studio are
 * their entry points.
 */
export const PROGRAMMATIC_TEMPLATE_IDS: readonly string[] = [
  CUSTOM_SCENE_TEMPLATE_ID,
  CUSTOM_SCRIPT_TEMPLATE_ID,
  CUSTOM_COMPONENT_TEMPLATE_ID,
];

/** True when a template can be inserted from the studio picker by itself. */
export function isBrowsableTemplate(template: MotionTemplate): boolean {
  return !PROGRAMMATIC_TEMPLATE_IDS.includes(template.id);
}

export interface MotionCatalogParam {
  key: string;
  label: string;
  type: MotionParam['type'];
  default: string | number | boolean;
  options?: string[];
  min?: number;
  max?: number;
  step?: number;
}

export interface MotionCatalogEntry {
  id: string;
  name: string;
  category: MotionCategory;
  description: string;
  defaultDuration: number;
  minDuration: number;
  maxDuration: number;
  params: MotionCatalogParam[];
}

type RegistryLike = Pick<MotionTemplateRegistry, 'list' | 'get' | 'has'>;

function cloneParam(param: MotionParam): MotionCatalogParam {
  const clone: MotionCatalogParam = {
    key: param.key,
    label: param.label,
    type: param.type,
    default: param.default,
  };
  if (param.options) clone.options = [...param.options];
  if (param.min !== undefined) clone.min = param.min;
  if (param.max !== undefined) clone.max = param.max;
  if (param.step !== undefined) clone.step = param.step;
  return clone;
}

function toEntry(template: MotionTemplate): MotionCatalogEntry {
  return {
    id: template.id,
    name: template.name,
    category: template.category,
    description: template.description,
    defaultDuration: template.defaultDuration,
    minDuration: template.minDuration,
    maxDuration: template.maxDuration,
    params: template.params.map(cloneParam),
  };
}

/** Full catalog, in registry (design) order. Safe to JSON.stringify. */
export function getMotionCatalog(registry: RegistryLike = motionRegistry): MotionCatalogEntry[] {
  return registry.list().filter(isBrowsableTemplate).map(toEntry);
}

export function getMotionCatalogEntry(
  id: string,
  registry: RegistryLike = motionRegistry,
): MotionCatalogEntry | undefined {
  const template = registry.get(id);
  return template ? toEntry(template) : undefined;
}

/** The contract summary shape (see MotionTemplateSummary in types.ts). */
export function getMotionCatalogSummary(
  registry: RegistryLike = motionRegistry,
): MotionTemplateSummary[] {
  return registry.list().map((template) => ({
    id: template.id,
    name: template.name,
    category: template.category,
    description: template.description,
    params: template.params.map(cloneParam),
    defaultDuration: template.defaultDuration,
  }));
}

/** Catalog grouped by category, in registry order. */
export function getMotionCatalogByCategory(
  registry: RegistryLike = motionRegistry,
): Partial<Record<MotionCategory, MotionCatalogEntry[]>> {
  const grouped: Partial<Record<MotionCategory, MotionCatalogEntry[]>> = {};
  for (const template of registry.list()) {
    if (!isBrowsableTemplate(template)) continue;
    const list = grouped[template.category] ?? (grouped[template.category] = []);
    list.push(toEntry(template));
  }
  return grouped;
}

/** All template ids in registry order. */
export function getMotionTemplateIds(registry: RegistryLike = motionRegistry): string[] {
  return registry.list().map((template) => template.id);
}

function formatParamDoc(param: MotionCatalogParam): string {
  const flags: string[] = [];
  if (param.options) flags.push(param.options.join('|'));
  else if (param.min !== undefined || param.max !== undefined) {
    const range = `${param.min ?? ''}..${param.max ?? ''}`;
    flags.push(param.step !== undefined ? `${range} step ${param.step}` : range);
  }
  const suffix = flags.length > 0 ? ` [${flags.join('; ')}]` : '';
  return `${param.key}=${JSON.stringify(param.default)} (${param.type})${suffix} — ${param.label}`;
}

export interface MotionCatalogPromptOptions {
  /** id/category/duration/description only; no params (smaller prompt). */
  compact?: boolean;
  /** restrict to specific template ids, in catalog order */
  ids?: string[];
  registry?: RegistryLike;
}

/**
 * Compact text block for the planner system prompt. Deterministic: same
 * registry -> byte-identical string. Lists defaults so the model can omit
 * params instead of inventing them.
 */
export function formatMotionCatalogForPrompt(
  options: MotionCatalogPromptOptions = {},
): string {
  const registry = options.registry ?? motionRegistry;
  const idFilter = options.ids ? new Set(options.ids) : null;
  const entries = getMotionCatalog(registry).filter((entry) => !idFilter || idFilter.has(entry.id));
  const lines: string[] = [
    'MOTION TEMPLATES — use only these templateId values. params are optional overrides; defaults shown. Durations in seconds.',
  ];
  for (const entry of entries) {
    if (options.compact) {
      lines.push(
        `- ${entry.id} [${entry.category}] ${entry.name} — default ${entry.defaultDuration}s, range ${entry.minDuration}-${entry.maxDuration}s. ${entry.description}`,
      );
      continue;
    }
    lines.push(
      `- ${entry.id} [${entry.category}] ${entry.name} — default ${entry.defaultDuration}s, range ${entry.minDuration}-${entry.maxDuration}s: ${entry.description}`,
    );
    lines.push(`  params: ${entry.params.map(formatParamDoc).join('; ')}`);
  }
  return lines.join('\n');
}
