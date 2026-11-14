/**
 * Layouts browser: split-screen, grid and picture-in-picture arrangements.
 * Each tile is a diagram of the layout's own normalised rects, so the geometry
 * on screen is the geometry that will be applied.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { LAYOUTS } from '@/core/catalog/layouts';
import type { LayoutDef } from '@/core/catalog/types';
import { familyLabel } from './catalogPreview';
import { layoutDiagram } from './catalogShapes';
import {
  CatalogEmptyState,
  CatalogFilterRow,
  catalogCounts,
  filterCatalog,
} from './catalogFilter';
import './catalog.css';

function LayoutTile({
  layout,
  enabled,
  reason,
  onApply,
}: {
  layout: LayoutDef;
  enabled: boolean;
  reason: string;
  onApply: (layoutId: string) => void;
}) {
  const art: ReactNode = (
    <>
      <span className="catalog-tile__art catalog-tile__art--layout">
        {layoutDiagram(layout.rects)}
      </span>
      <span className="catalog-tile__name">{layout.name}</span>
      <span className="catalog-tile__meta t-mono">
        {layout.slots} slots · {Math.round(layout.gap * 100)} gap
      </span>
    </>
  );

  if (!enabled) {
    return (
      <div className="catalog-tile catalog-tile--layout is-disabled" aria-disabled="true">
        {art}
        <span className="catalog-tile__reason">{reason}</span>
      </div>
    );
  }

  return (
    <button
      type="button"
      className="catalog-tile catalog-tile--layout"
      aria-label={`Apply the ${layout.name} layout to ${layout.slots} selected clips. ${layout.note}`}
      title={layout.note}
      onClick={() => onApply(layout.id)}
    >
      {art}
    </button>
  );
}

export interface LayoutsBrowserProps {
  selectionCount: number;
  onApply: (layoutId: string) => void;
}

export function LayoutsBrowser({ selectionCount, onApply }: LayoutsBrowserProps) {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('all');

  const fields = (layout: LayoutDef) => [layout.name, layout.note, layout.family];
  const counts = useMemo(() => catalogCounts(LAYOUTS, query, fields), [query]);
  const visible = useMemo(() => filterCatalog(LAYOUTS, family, query, fields), [family, query]);
  const heading = family === 'all' ? 'All layouts' : familyLabel(family);

  return (
    <div className="panelstack">
      <CatalogFilterRow
        id="catalog-layouts-filter"
        label="Filter layouts"
        placeholder="Search layouts and notes"
        query={query}
        onQueryChange={setQuery}
        families={Array.from(new Set(LAYOUTS.map((layout) => layout.family)))}
        family={family}
        onFamilyChange={setFamily}
        counts={counts}
        totalCount={LAYOUTS.length}
      />

      <div className="panel-blockhead">
        <span className="t-eyebrow">{heading}</span>
        <span className="t-mono catalog-layouts__count">
          {selectionCount} {selectionCount === 1 ? 'clip' : 'clips'} selected
        </span>
      </div>

      {visible.length === 0 ? (
        <CatalogEmptyState
          title="No layouts match this filter"
          body={`Nothing in the layout library matches “${query}”. Clear the search or choose another family chip.`}
        />
      ) : (
        <ul className="catalog-grid catalog-grid--layouts">
          {visible.map((layout) => {
            const enabled = selectionCount >= layout.slots;
            const short = Math.max(1, layout.slots - selectionCount);
            return (
              <li key={layout.id}>
                <LayoutTile
                  layout={layout}
                  enabled={enabled}
                  reason={
                    enabled
                      ? ''
                      : `Select ${short} more ${short === 1 ? 'clip' : 'clips'} to use this layout`
                  }
                  onApply={onApply}
                />
              </li>
            );
          })}
        </ul>
      )}

      <p className="panelnote">
        A layout assigns one slot to each selected clip, in timeline order, and rewrites that clip&rsquo;s
        position and scale. Nothing is trimmed and no clip is dropped.
      </p>
    </div>
  );
}
