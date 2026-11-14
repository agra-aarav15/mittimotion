/**
 * Titles browser: title templates grouped by family, each tile a live preview
 * of the template's own type style on a dark 16:9 plate.
 */
import { useMemo, useState } from 'react';
import { Field, Select } from '@/ui/primitives';
import { TITLES, TITLE_FAMILIES } from '@/core/catalog/titles';
import type { TitleDef } from '@/core/catalog/types';
import { familyLabel, usePreviewCanvas } from './catalogPreview';
import { drawTitlePreview, resolveTitleStyle } from './catalogTitleArt';
import {
  CatalogEmptyState,
  CatalogFilterRow,
  catalogCounts,
  filterCatalog,
} from './catalogFilter';
import './catalog.css';

/** Durations offered by the insert control: one second to eight. */
const DURATION_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8];
const DEFAULT_DURATION = 3;

function durationOptions(selected: number): Array<{ value: string; label: string }> {
  const values = DURATION_OPTIONS.includes(selected)
    ? DURATION_OPTIONS
    : [...DURATION_OPTIONS, selected].sort((a, b) => a - b);
  return values.map((seconds) => ({ value: String(seconds), label: `${seconds}s` }));
}

function TitleTile({
  title,
  duration,
  onInsert,
}: {
  title: TitleDef;
  duration: number;
  onInsert: (title: TitleDef, duration: number) => void;
}) {
  const style = useMemo(() => resolveTitleStyle(title.textStyle), [title]);
  const ref = usePreviewCanvas(
    (ctx, w, h) => drawTitlePreview(ctx, w, h, style, title.sampleText),
    [style, title.sampleText],
  );

  return (
    <button
      type="button"
      className="catalog-tile catalog-tile--title"
      aria-label={`Insert ${title.name}, ${duration} seconds`}
      title={title.note}
      onClick={() => onInsert(title, duration)}
    >
      <span className="catalog-tile__art">
        <canvas className="catalog-tile__canvas" ref={ref} />
      </span>
      <span className="catalog-tile__name">{title.name}</span>
      <span className="catalog-tile__meta t-mono">{duration}s</span>
    </button>
  );
}

export interface TitlesBrowserProps {
  playhead: number;
  onInsert: (title: TitleDef, duration: number) => void;
}

export function TitlesBrowser({ playhead, onInsert }: TitlesBrowserProps) {
  const [query, setQuery] = useState('');
  const [family, setFamily] = useState('all');
  const [duration, setDuration] = useState(DEFAULT_DURATION);

  const fields = (title: TitleDef) => [title.name, title.note, title.sampleText];
  const counts = useMemo(() => catalogCounts(TITLES, query, fields), [query]);
  const visible = useMemo(() => filterCatalog(TITLES, family, query, fields), [family, query]);
  const heading = family === 'all' ? 'All titles' : familyLabel(family);

  return (
    <div className="panelstack">
      <CatalogFilterRow
        id="catalog-titles-filter"
        label="Filter title templates"
        placeholder="Search titles and sample copy"
        query={query}
        onQueryChange={setQuery}
        families={TITLE_FAMILIES}
        family={family}
        onFamilyChange={setFamily}
        counts={counts}
        totalCount={TITLES.length}
      />

      <Field label="Insert duration" hint="Placed at the playhead on the overlay track">
        <Select
          ariaLabel="Title insert duration"
          size="sm"
          value={String(duration)}
          options={durationOptions(duration)}
          onChange={(value) => setDuration(Number(value))}
        />
      </Field>

      <div className="panel-blockhead">
        <span className="t-eyebrow">{heading}</span>
        <span className="t-meta">{String(visible.length).padStart(2, '0')}</span>
      </div>

      {visible.length === 0 ? (
        <CatalogEmptyState
          title="No titles match this filter"
          body={`Nothing in the title library matches “${query}”. Clear the search or choose another family chip.`}
        />
      ) : (
        <ul className="catalog-grid catalog-grid--titles">
          {visible.map((title) => (
            <li key={title.id}>
              <TitleTile title={title} duration={duration} onInsert={onInsert} />
            </li>
          ))}
        </ul>
      )}

      <p className="panelnote">
        Clicking a tile inserts the title at {playhead.toFixed(2)}s for {duration}s. Edit the copy and type
        style in the inspector.
      </p>
    </div>
  );
}
