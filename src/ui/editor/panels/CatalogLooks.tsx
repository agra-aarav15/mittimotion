/**
 * Looks browser: colour looks grouped by family. Each tile previews the look by
 * grading the shared scene with the renderer's own `applyGrade`, so the tile is
 * the look and not a CSS approximation of it.
 */
import { useMemo, useState } from 'react';
import { LOOKS } from '@/core/catalog/looks';
import type { LookDef } from '@/core/catalog/types';
import { DEFAULT_GRADE } from '@/core/types';
import { drawLookPreview, familyLabel, usePreviewCanvas } from './catalogPreview';
import {
  CatalogEmptyState,
  CatalogFilterRow,
  catalogCounts,
  filterCatalog,
} from './catalogFilter';
import './catalog.css';

function LookTile({
  look,
  active,
  hasSelection,
  onApply,
}: {
  look: LookDef;
  active: boolean;
  hasSelection: boolean;
  onApply: (lookId: string) => void;
}) {
  const grade = useMemo(() => ({ ...DEFAULT_GRADE, ...look.grade, look: look.id }), [look]);
  const ref = usePreviewCanvas((ctx, w, h) => drawLookPreview(ctx, w, h, grade), [grade]);

  return (
    <button
      type="button"
      className={`catalog-tile catalog-tile--look ${active ? 'is-selected' : ''}`.trim()}
      disabled={!hasSelection}
      aria-pressed={active}
      aria-label={`Apply the ${look.name} look to the selected clip. ${look.note}`}
      title={look.note}
      onClick={() => onApply(look.id)}
    >
      <span className="catalog-tile__art">
        <canvas className="catalog-tile__canvas" ref={ref} />
      </span>
      <span className="catalog-tile__name">{look.name}</span>
      <span className="catalog-tile__meta t-mono">{familyLabel(look.family)}</span>
      <span className="catalog-tile__note">{look.note}</span>
    </button>
  );
}

export interface LooksBrowserProps {
  hasSelection: boolean;
  activeLook: string | null;
  onApply: (lookId: string) => void;
}

export function LooksBrowser({ hasSelection, activeLook, onApply }: LooksBrowserProps) {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('all');

  const fields = (look: LookDef) => [look.name, look.note, look.family];
  const counts = useMemo(() => catalogCounts(LOOKS, query, fields), [query]);
  const visible = useMemo(() => filterCatalog(LOOKS, family, query, fields), [family, query]);
  const heading = family === 'all' ? 'All looks' : familyLabel(family);

  return (
    <div className="panelstack">
      <CatalogFilterRow
        id="catalog-looks-filter"
        label="Filter colour looks"
        placeholder="Search looks and notes"
        query={query}
        onQueryChange={setQuery}
        families={Array.from(new Set(LOOKS.map((look) => look.family)))}
        family={family}
        onFamilyChange={setFamily}
        counts={counts}
        totalCount={LOOKS.length}
      />

      <div className="panel-blockhead">
        <span className="t-eyebrow">{heading}</span>
        <span className="t-meta">{activeLook ? `active: ${activeLook}` : 'no look applied'}</span>
      </div>

      {hasSelection ? null : (
        <p className="panelnote" role="status">
          Select a clip on the timeline to apply a look. Every tile below is graded with the real renderer.
        </p>
      )}

      {visible.length === 0 ? (
        <CatalogEmptyState
          title="No looks match this filter"
          body={`Nothing in the look library matches “${query}”. Clear the search or choose another family chip.`}
        />
      ) : (
        <ul className="catalog-grid">
          {visible.map((look) => (
            <li key={look.id}>
              <LookTile
                look={look}
                active={look.id === activeLook}
                hasSelection={hasSelection}
                onApply={onApply}
              />
            </li>
          ))}
        </ul>
      )}

      <p className="panelnote">
        A look is a reusable partial grade. Applying one keeps the clip&rsquo;s own tone adjustments and
        sits under them in the render order.
      </p>
    </div>
  );
}
