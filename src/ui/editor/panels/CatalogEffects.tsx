/**
 * Effects browser: the clip-effect library, grouped by family. Each tile draws
 * the shared preview scene and then applies the effect through the renderer's
 * own `applyEffects`, so the tile shows what the clip will actually get.
 */
import { useMemo, useState } from 'react';
import { IconCheck } from '@/ui/icons';
import { EFFECTS } from '@/core/catalog/effects';
import type { EffectDef } from '@/core/catalog/types';
import type { EffectId } from '@/core/types';
import { drawEffectPreview, familyLabel, usePreviewCanvas } from './catalogPreview';
import {
  CatalogEmptyState,
  CatalogFilterRow,
  catalogCounts,
  filterCatalog,
} from './catalogFilter';
import './catalog.css';

function EffectTile({
  effect,
  added,
  hasSelection,
  onAdd,
  onRemove,
}: {
  effect: EffectDef;
  added: boolean;
  hasSelection: boolean;
  onAdd: (id: EffectId) => void;
  onRemove: (id: EffectId) => void;
}) {
  const ref = usePreviewCanvas(
    (ctx, w, h) => drawEffectPreview(ctx, w, h, effect.id),
    [effect.id],
  );

  return (
    <div className={`catalog-tile catalog-tile--effect ${added ? 'is-added' : ''}`.trim()}>
      <span className="catalog-tile__art">
        <canvas className="catalog-tile__canvas" ref={ref} />
        {added ? (
          <span className="catalog-tile__badge">
            <IconCheck size={11} />
            Added
          </span>
        ) : null}
      </span>
      <span className="catalog-tile__name">{effect.name}</span>
      <span className="catalog-tile__meta t-mono">
        {Math.round(effect.defaultAmount * 100)}%
      </span>
      <button
        type="button"
        className={`catalog-tile__action ${added ? 'is-on' : ''}`.trim()}
        disabled={!hasSelection}
        aria-pressed={added}
        aria-label={
          added
            ? `Remove ${effect.name} from the selected clip`
            : `Add ${effect.name} to the selected clip`
        }
        onClick={() => (added ? onRemove(effect.id) : onAdd(effect.id))}
      >
        {added ? 'Added · remove' : '+ Add'}
      </button>
    </div>
  );
}

export interface EffectsBrowserProps {
  hasSelection: boolean;
  activeEffectIds: EffectId[];
  onAdd: (id: EffectId) => void;
  onRemove: (id: EffectId) => void;
}

export function EffectsBrowser({
  hasSelection,
  activeEffectIds,
  onAdd,
  onRemove,
}: EffectsBrowserProps) {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('all');

  const fields = (effect: EffectDef) => [effect.name, effect.note, effect.family];
  const counts = useMemo(() => catalogCounts(EFFECTS, query, fields), [query]);
  const visible = useMemo(() => filterCatalog(EFFECTS, family, query, fields), [family, query]);
  const heading = family === 'all' ? 'All effects' : familyLabel(family);
  const active = new Set<string>(activeEffectIds);

  return (
    <div className="panelstack">
      <CatalogFilterRow
        id="catalog-effects-filter"
        label="Filter effects"
        placeholder="Search effects and notes"
        query={query}
        onQueryChange={setQuery}
        families={Array.from(new Set(EFFECTS.map((effect) => effect.family)))}
        family={family}
        onFamilyChange={setFamily}
        counts={counts}
        totalCount={EFFECTS.length}
      />

      <div className="panel-blockhead">
        <span className="t-eyebrow">{heading}</span>
        <span className="t-meta">
          {active.size} on clip · {visible.length} shown
        </span>
      </div>

      {hasSelection ? null : (
        <p className="panelnote" role="status">
          Select a clip on the timeline to add effects. Previews below are drawn with each effect at its
          default strength.
        </p>
      )}

      {visible.length === 0 ? (
        <CatalogEmptyState
          title="No effects match this filter"
          body={`Nothing in the effect library matches “${query}”. Clear the search or choose another family chip.`}
        />
      ) : (
        <ul className="catalog-grid">
          {visible.map((effect) => (
            <li key={effect.id}>
              <EffectTile
                effect={effect}
                added={active.has(effect.id)}
                hasSelection={hasSelection}
                onAdd={onAdd}
                onRemove={onRemove}
              />
            </li>
          ))}
        </ul>
      )}

      <p className="panelnote">
        Effects stack in the order they are added and are applied after the grade. Remove one with the
        Added control on its tile or in the inspector.
      </p>
    </div>
  );
}
