/**
 * Motion template registry: the single place the compositor, the Motion studio
 * UI and the AI planner resolve templates by id.
 *
 * Usage:
 *   motionRegistry.list()        -> MotionTemplate[]
 *   motionRegistry.get('lower-third')
 *   motionRegistry.has('lower-third')
 */
import type { MotionCategory, MotionRegistry, MotionTemplate } from './types';
import { motionTemplates } from './templates/index';

/**
 * Small, deterministic registry. Duplicate ids are a programming error and
 * throw immediately (a duplicate would make AI plans ambiguous).
 */
export class MotionTemplateRegistry implements MotionRegistry {
  private readonly ordered: MotionTemplate[];
  private readonly byId: Map<string, MotionTemplate>;

  constructor(templates: readonly MotionTemplate[] = motionTemplates) {
    this.ordered = [...templates];
    this.byId = new Map();
    for (const template of this.ordered) {
      if (!template.id || template.id.trim() !== template.id) {
        throw new Error(`Motion template id must be a clean non-empty string (got "${template.id}").`);
      }
      if (this.byId.has(template.id)) {
        throw new Error(`Duplicate motion template id "${template.id}".`);
      }
      this.byId.set(template.id, template);
    }
  }

  /** All templates in registry (design) order. Returns a copy. */
  list(): MotionTemplate[] {
    return [...this.ordered];
  }

  get(id: string): MotionTemplate | undefined {
    return this.byId.get(id);
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  /** Templates grouped by category, in registry order. */
  listByCategory(category: MotionCategory): MotionTemplate[] {
    return this.ordered.filter((template) => template.category === category);
  }

  get size(): number {
    return this.ordered.length;
  }
}

export function createMotionRegistry(
  templates: readonly MotionTemplate[] = motionTemplates,
): MotionTemplateRegistry {
  return new MotionTemplateRegistry(templates);
}

/** The app-wide registry. Import this instead of constructing one. */
export const motionRegistry = createMotionRegistry();

export function listMotionTemplates(): MotionTemplate[] {
  return motionRegistry.list();
}

export function getMotionTemplate(id: string): MotionTemplate | undefined {
  return motionRegistry.get(id);
}

export function hasMotionTemplate(id: string): boolean {
  return motionRegistry.has(id);
}

/** category -> templates, only for categories that have templates. */
export function getTemplatesByCategory(): Partial<Record<MotionCategory, MotionTemplate[]>> {
  const grouped: Partial<Record<MotionCategory, MotionTemplate[]>> = {};
  for (const template of motionRegistry.list()) {
    const list = grouped[template.category] ?? (grouped[template.category] = []);
    list.push(template);
  }
  return grouped;
}
