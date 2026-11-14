/**
 * Filter row shared by every catalog browser: a text filter, a family chip
 * group and the honest empty state for a filter that matches nothing.
 */
import type { ReactNode } from 'react';
import { TextInput } from '@/ui/primitives';
import { IconSearch } from '@/ui/icons';
import { familyLabel, matchesQuery } from './catalogPreview';
import './catalog.css';

export interface CatalogFilterRowProps {
  /** id fed to the input's label */
  id: string;
  /** e.g. "Filter titles" */
  label: string;
  placeholder: string;
  query: string;
  onQueryChange: (value: string) => void;
  /** `all` is added by this component */
  families: ReadonlyArray<string>;
  family: string;
  onFamilyChange: (family: string) => void;
  /** live count of the rows behind each family chip */
  counts: Record<string, number>;
  totalCount: number;
}

export function CatalogFilterRow({
  id,
  label,
  placeholder,
  query,
  onQueryChange,
  families,
  family,
  onFamilyChange,
  counts,
  totalCount,
}: CatalogFilterRowProps) {
  const options = ['all', ...families];
  return (
    <div className="catalog-filter">
      <div className="catalog-filter__search">
        <span className="catalog-filter__glyph" aria-hidden="true">
          <IconSearch size={13} />
        </span>
        <TextInput
          id={id}
          className="catalog-filter__input"
          type="search"
          value={query}
          placeholder={placeholder}
          aria-label={label}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>
      <div className="catalog-filter__chips" role="radiogroup" aria-label={`${label} family`}>
        {options.map((option) => {
          const selected = option === family;
          const count = option === 'all' ? totalCount : counts[option] ?? 0;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={selected}
              className={`catalog-chip ${selected ? 'is-checked' : ''}`.trim()}
              onClick={() => onFamilyChange(option)}
            >
              {option === 'all' ? 'All' : familyLabel(option)}
              <span className="catalog-chip__count">{count}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface CatalogEmptyStateProps {
  title: string;
  body: ReactNode;
}

export function CatalogEmptyState({ title, body }: CatalogEmptyStateProps) {
  return (
    <div className="catalog-empty" role="status">
      <p className="catalog-empty__title">{title}</p>
      <p className="catalog-empty__body">{body}</p>
    </div>
  );
}

/**
 * Filter helper: family first, then a case-insensitive match over the fields
 * the tile actually shows.
 */
export function filterCatalog<T extends { family: string }>(
  items: readonly T[],
  family: string,
  query: string,
  fields: (item: T) => Array<string | undefined>,
): T[] {
  const trimmed = query.trim();
  return items.filter((item) => {
    if (family !== 'all' && item.family !== family) return false;
    return matchesQuery(fields(item), trimmed);
  });
}

/** Live per-family counts for the chips, ignoring the current family chip. */
export function catalogCounts<T extends { family: string }>(
  items: readonly T[],
  query: string,
  fields: (item: T) => Array<string | undefined>,
): Record<string, number> {
  const trimmed = query.trim();
  const counts: Record<string, number> = {};
  for (const item of items) {
    if (!matchesQuery(fields(item), trimmed)) continue;
    counts[item.family] = (counts[item.family] ?? 0) + 1;
  }
  return counts;
}
