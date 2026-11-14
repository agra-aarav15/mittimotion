import { LIBRARY_TABS, resolvePanelId } from './EditorLeftPanel';
import type { AnyEditorPanelId, EditorPanelId } from './EditorLeftPanel';
import './editor.css';
import './dock.css';

export interface EditorRailProps {
  active: AnyEditorPanelId;
  onSelect: (id: EditorPanelId) => void;
}

/**
 * The editor's far-left workspace dock: six workspaces, always visible, no
 * horizontal strip and no scrollbar. A legacy id keeps the owning workspace
 * highlighted, so `'titles'` lights up `text`. Selecting the active item is a
 * collapse toggle — the rail reports the id and the workspace decides whether
 * that means "switch" or "close the drawer".
 */
export function EditorRail({ active, onSelect }: EditorRailProps) {
  const primary = resolvePanelId(active).primary;

  return (
    <nav className="edrail" aria-label="Editor workspaces">
      {LIBRARY_TABS.map((item) => {
        const Glyph = item.icon;
        const selected = item.id === primary;
        return (
          <button
            key={item.id}
            type="button"
            className={`edrail__item ${selected ? 'is-active' : ''}`.trim()}
            title={item.hint}
            aria-label={item.id === 'ai' ? 'AI Director' : undefined}
            aria-pressed={selected}
            aria-current={selected ? 'true' : undefined}
            onClick={() => onSelect(item.id)}
          >
            <span className="edrail__icon" aria-hidden="true">
              <Glyph size={18} />
            </span>
            <span className="edrail__label">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}