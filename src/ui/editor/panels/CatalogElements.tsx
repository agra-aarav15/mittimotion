/**
 * Elements browser: shapes, stickers, frames, social furniture and callouts.
 * Every tile is an inline SVG drawn from the element's own ShapeStyle — no
 * emoji, no glyph fonts, no image assets.
 */
import { useMemo, useState } from 'react';
import { ELEMENTS, ELEMENT_FAMILIES } from '@/core/catalog/elements';
import type { ElementDef } from '@/core/catalog/types';
import { familyLabel } from './catalogPreview';
import { elementShape } from './catalogShapes';
import {
  CatalogEmptyState,
  CatalogFilterRow,
  catalogCounts,
  filterCatalog,
} from './catalogFilter';
import './catalog.css';

function ElementTile({
  element,
  onInsert,
}: {
  element: ElementDef;
  onInsert: (element: ElementDef) => void;
}) {
  return (
    <button
      type="button"
      className="catalog-tile catalog-tile--element"
      aria-label={`Insert ${element.name}`}
      title={element.note}
      onClick={() => onInsert(element)}
    >
      <span className="catalog-tile__art catalog-tile__art--element">
        {elementShape(element.shape)}
      </span>
      <span className="catalog-tile__name">{element.name}</span>
      <span className="catalog-tile__meta t-mono">{element.defaultDuration}s</span>
    </button>
  );
}

export interface ElementsBrowserProps {
  playhead: number;
  onInsert: (element: ElementDef) => void;
}

export function ElementsBrowser({ playhead, onInsert }: ElementsBrowserProps) {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('all');

  const fields = (element: ElementDef) => [element.name, element.note, element.family];
  const counts = useMemo(() => catalogCounts(ELEMENTS, query, fields), [query]);
  const visible = useMemo(() => filterCatalog(ELEMENTS, family, query, fields), [family, query]);
  const heading = family === 'all' ? 'All elements' : familyLabel(family);

  return (
    <div className="panelstack">
      <CatalogFilterRow
        id="catalog-elements-filter"
        label="Filter elements"
        placeholder="Search shapes, stickers and frames"
        query={query}
        onQueryChange={setQuery}
        families={ELEMENT_FAMILIES}
        family={family}
        onFamilyChange={setFamily}
        counts={counts}
        totalCount={ELEMENTS.length}
      />

      <div className="panel-blockhead">
        <span className="t-eyebrow">{heading}</span>
        <span className="t-meta">{String(visible.length).padStart(2, '0')}</span>
      </div>

      {visible.length === 0 ? (
        <CatalogEmptyState
          title="No elements match this filter"
          body={`Nothing in the element library matches “${query}”. Clear the search or choose another family chip.`}
        />
      ) : (
        <ul className="catalog-grid">
          {visible.map((element) => (
            <li key={element.id}>
              <ElementTile element={element} onInsert={onInsert} />
            </li>
          ))}
        </ul>
      )}

      <p className="panelnote">
        Clicking a tile inserts the element at {playhead.toFixed(2)}s on the overlay track. Fill, stroke and
        radius stay editable in the inspector.
      </p>
    </div>
  );
}
