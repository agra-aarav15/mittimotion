/**
 * Command palette.
 *
 * One keyboard-first surface for the actions that actually exist in this build.
 * Every entry calls a real store action or navigates for real; nothing here is
 * a decorative shortcut.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '@/ui/primitives';
import { useEditorStore } from '@/core/store';
import './commandPalette.css';

export interface PaletteCommand {
  id: string;
  label: string;
  hint?: string;
  group: string;
  run: () => void;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  commands: PaletteCommand[];
}

export function CommandPalette({ open, onClose, commands }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActive(0);
      const id = window.setTimeout(() => inputRef.current?.focus(), 0);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (command) =>
        command.label.toLowerCase().includes(q) ||
        command.group.toLowerCase().includes(q) ||
        (command.hint ?? '').toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setActive((current) => Math.min(current, Math.max(0, results.length - 1)));
  }, [results.length]);

  const choose = (index: number) => {
    const command = results[index];
    if (!command) return;
    command.run();
    onClose();
  };

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ command: PaletteCommand; index: number }>>();
    results.forEach((command, index) => {
      const list = map.get(command.group) ?? [];
      list.push({ command, index });
      map.set(command.group, list);
    });
    return [...map.entries()];
  }, [results]);

  return (
    <Dialog open={open} onClose={onClose} title="Command palette" width={560} hideClose>
      <div className="palette">
        <input
          ref={inputRef}
          className="palette__input"
          type="search"
          placeholder="Type a command…"
          aria-label="Search commands"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((i) => Math.min(results.length - 1, i + 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((i) => Math.max(0, i - 1));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              choose(active);
            }
          }}
        />

        {results.length === 0 ? (
          <p className="palette__empty">No command matches “{query}”.</p>
        ) : (
          <div className="palette__list" role="listbox" aria-label="Commands">
            {grouped.map(([group, items]) => (
              <div className="palette__group" key={group}>
                <p className="palette__grouphead t-eyebrow">{group}</p>
                {items.map(({ command, index }) => (
                  <button
                    key={command.id}
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    className={`palette__item ${index === active ? 'is-active' : ''}`.trim()}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => choose(index)}
                  >
                    <span className="palette__label">{command.label}</span>
                    {command.hint ? <span className="palette__hint t-mono">{command.hint}</span> : null}
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}

        <p className="palette__foot t-meta">↑↓ move · enter run · esc close</p>
      </div>
    </Dialog>
  );
}

/** Commands available in the editor, built from live store state. */
export function useEditorCommands(navigate: (screen: string) => void): PaletteCommand[] {
  return useMemo(() => {
    const store = () => useEditorStore.getState();
    return [
      { id: 'play', label: 'Play / pause', hint: 'Space', group: 'Transport', run: () => store().togglePlay() },
      { id: 'home', label: 'Go to start', hint: 'Home', group: 'Transport', run: () => store().seek(0) },
      { id: 'undo', label: 'Undo', hint: 'Ctrl Z', group: 'History', run: () => store().undo() },
      { id: 'redo', label: 'Redo', hint: 'Ctrl Shift Z', group: 'History', run: () => store().redo() },
      {
        id: 'delete',
        label: 'Delete selected clips',
        hint: 'Del',
        group: 'Edit',
        run: () => store().deleteSelection(),
      },
      {
        id: 'split',
        label: 'Split at playhead',
        hint: 'S',
        group: 'Edit',
        run: () => store().splitAtPlayhead(),
      },
      {
        id: 'ripple-delete',
        label: 'Ripple delete selected clips',
        hint: 'Shift Del',
        group: 'Edit',
        run: () => store().rippleDeleteSelection(),
      },
      {
        id: 'duplicate',
        label: 'Duplicate selected clip',
        group: 'Edit',
        run: () => {
          const state = store();
          const id = state.selection.clipIds[0];
          if (id) state.duplicateClip(id);
        },
      },
      { id: 'autoedit', label: 'Master Auto-Edit…', group: 'Create', run: () => navigate('autoedit') },
      { id: 'ai-director', label: 'AI Director', hint: 'Ctrl J', group: 'Create', run: () => navigate('ai-director') },
      { id: 'motion', label: 'Motion graphics', group: 'Create', run: () => navigate('motion') },
      { id: 'captions', label: 'Captions', group: 'Create', run: () => navigate('captions') },
      { id: 'export', label: 'Export video', group: 'Output', run: () => navigate('export') },
      { id: 'settings', label: 'AI providers & settings', group: 'Output', run: () => navigate('settings') },
      { id: 'library', label: 'Back to library', group: 'Navigate', run: () => navigate('home') },
    ];
  }, [navigate]);
}
