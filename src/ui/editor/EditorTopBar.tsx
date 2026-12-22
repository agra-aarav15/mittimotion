import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button, IconButton, Menu, Tooltip, useToast } from '@/ui/primitives';
import { useEditorStore } from '@/core/store';
import { BrandMark } from '@/ui/brand/BrandMark';
import { shortcutHint } from '@/ui/shell/ScreenChrome';
import {
  STUDIO_THEMES,
  THEME_CHANGE_EVENT,
  applyStudioTheme,
  readStoredTheme,
  type StudioThemeId,
} from '@/design/themes';
import {
  IconCheck,
  IconChevronDown,
  IconChevronLeft,
  IconExport,
  IconMore,
  IconPlus,
  IconRedo,
  IconSearch,
  IconSettings,
  IconUndo,
  IconWand,
} from '@/ui/icons';
import './editor.css';
import './editorTopBar.css';

/** The four sequence ratios the aspect quick-switcher offers. */
export type EditorAspect = '16:9' | '9:16' | '1:1' | '4:5';

const ASPECTS: ReadonlyArray<{ id: EditorAspect; label: string }> = [
  { id: '16:9', label: '16:9 Landscape' },
  { id: '9:16', label: '9:16 Vertical' },
  { id: '1:1', label: '1:1 Square' },
  { id: '4:5', label: '4:5 Portrait' },
];

export interface EditorTopBarProps {
  projectName?: string;
  aspectLabel?: string;
  resolution?: string;
  fps?: number;
  dirty?: boolean;
  onBackToLibrary?: () => void;
  onRenameProject?: (name: string) => void;
  onAspectChange?: (aspect: EditorAspect) => void;
  onOpenExport?: () => void;
  onOpenHistory?: () => void;
  onOpenSettings?: () => void;
  onOpenAiDirector?: () => void;
  onOpenImport?: () => void;
  onSave?: () => void;
  onCommandPalette?: () => void;
  /** @deprecated v3 removed these entries; accepted only so old callers compile */
  onOpenAutoEdit?: () => void;
  /** @deprecated v3 removed these entries; accepted only so old callers compile */
  onOpenAutoCut?: () => void;
  /** @deprecated v3 removed these entries; accepted only so old callers compile */
  onOpenVibe?: () => void;
}

/** Which of the four ratios the caller's label is currently describing. */
function aspectFromLabel(label: string): EditorAspect | null {
  return ASPECTS.find((entry) => label.includes(entry.id))?.id ?? null;
}

/**
 * Editor top bar: the sequence on the left, history in the middle, the four
 * things you do next on the right. There is exactly one AI entry point — the
 * `AI Director` button — and no per-tool AI buttons competing with it.
 */
export function EditorTopBar({
  projectName = '',
  aspectLabel = '',
  resolution = '',
  fps = 0,
  dirty = false,
  onBackToLibrary,
  onRenameProject,
  onAspectChange,
  onOpenExport,
  onOpenHistory,
  onOpenSettings,
  onOpenAiDirector,
  onOpenImport,
  onSave,
  onCommandPalette,
}: EditorTopBarProps) {
  const { toast } = useToast();
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const canUndo = useEditorStore((s) => s.history.index >= 0);
  const canRedo = useEditorStore((s) => s.history.index < s.history.entries.length - 1);

  // Inline rename: the input follows the store, commits on blur/Enter, reverts
  // on Escape. A store-driven rename elsewhere re-seeds the field.
  const [draftName, setDraftName] = useState(projectName);
  const [theme, setTheme] = useState<StudioThemeId>(() => readStoredTheme());
  const revertingName = useRef(false);
  useEffect(() => {
    setDraftName(projectName);
  }, [projectName]);

  useEffect(() => {
    const onThemeChange = (event: Event) => {
      const next = (event as CustomEvent<StudioThemeId>).detail;
      if (next) setTheme(next);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
  }, []);

  const commitName = () => {
    if (revertingName.current) {
      revertingName.current = false;
      setDraftName(projectName);
      return;
    }
    const next = draftName.trim();
    if (next.length === 0 || next === projectName) {
      setDraftName(projectName);
      return;
    }
    onRenameProject?.(next);
  };

  const onNameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      event.currentTarget.blur();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      revertingName.current = true;
      setDraftName(projectName);
      event.currentTarget.blur();
    }
  };

  const currentAspect = aspectFromLabel(aspectLabel);
  const aspectText = currentAspect ?? aspectLabel;
  const spec = [resolution, fps > 0 ? `${fps} fps` : ''].filter(Boolean).join(' · ');

  return (
    <header className="edtop etb">
      <div className="etb__left">
        <BrandMark size={26} />
        <span className="etb__word">MittiMotion</span>
        <Tooltip label="Projects" side="bottom">
          <IconButton
            label="Back to projects"
            size="sm"
            icon={<IconChevronLeft size={17} />}
            onClick={onBackToLibrary}
          />
        </Tooltip>
        <span className="etb__divider" aria-hidden="true" />

        <input
          className="etb__title"
          value={draftName}
          aria-label="Project name"
          spellCheck={false}
          placeholder="Untitled project"
          onChange={(event) => setDraftName(event.target.value)}
          onBlur={commitName}
          onKeyDown={onNameKeyDown}
        />

        <Menu
          label="Sequence aspect ratio"
          align="start"
          items={ASPECTS.map((entry) => ({
            id: entry.id,
            label: entry.label,
            icon: currentAspect === entry.id ? <IconCheck size={14} /> : undefined,
            disabled: onAspectChange === undefined,
            onSelect: () => onAspectChange?.(entry.id),
          }))}
        >
          <button
            type="button"
            className="etb__pill"
            aria-label={`Aspect ratio ${aspectText || 'unknown'}${spec ? `, ${spec}` : ''}`}
            title={spec ? `${aspectText} · ${spec}` : aspectText}
          >
            <span className="etb__pill-label t-mono">{aspectText || '—'}</span>
            <IconChevronDown size={12} />
          </button>
        </Menu>

        <span
          className={`etb__save-dot ${dirty ? 'is-dirty' : ''}`.trim()}
          role="status"
          title={dirty ? 'Unsaved changes' : 'Saved locally'}
        >
          <span className="etb__dot" aria-hidden="true" />
          <span className="etb__save-text">{dirty ? 'Unsaved' : 'Saved'}</span>
        </span>
      </div>

      <div className="etb__center">
        <Tooltip label="Undo (Ctrl+Z)" side="bottom">
          <IconButton
            label="Undo"
            size="sm"
            icon={<IconUndo size={17} />}
            disabled={!canUndo}
            onClick={() => {
              if (!undo()) toast('Nothing to undo.');
            }}
          />
        </Tooltip>
        <Tooltip label="Redo (Ctrl+Y)" side="bottom">
          <IconButton
            label="Redo"
            size="sm"
            icon={<IconRedo size={17} />}
            disabled={!canRedo}
            onClick={() => {
              if (!redo()) toast('Nothing to redo.');
            }}
          />
        </Tooltip>
        <button
          type="button"
          className="etb__search"
          onClick={onCommandPalette}
          aria-label={`Search commands (${shortcutHint()})`}
        >
          <IconSearch size={14} />
          <span className="etb__search-label">Search</span>
          <kbd className="mm-kbd">{shortcutHint()}</kbd>
        </button>
      </div>

      <div className="etb__right">
        <Button
          variant="ghost"
          size="sm"
          className="etb__import"
          iconLeft={<IconPlus size={14} />}
          onClick={onOpenImport}
        >
          Import
        </Button>
        <Button variant="ghost" size="sm" className="etb__history" onClick={onOpenHistory}>
          History
        </Button>
        <Tooltip label="AI Director (Ctrl+J)" side="bottom">
          <Button
            variant="secondary"
            size="sm"
            className="etb__ai"
            iconLeft={<IconWand size={14} />}
            onClick={onOpenAiDirector}
          >
            AI Director
          </Button>
        </Tooltip>
        <Tooltip label="Settings and AI keys" side="bottom">
          <IconButton
            label="Settings and AI keys"
            size="sm"
            icon={<IconSettings size={16} />}
            onClick={onOpenSettings}
          />
        </Tooltip>
        <Menu
          label="Project actions"
          align="end"
          items={[
            { id: 'save', label: 'Save project', shortcut: 'Ctrl S', onSelect: () => onSave?.() },
            { id: 'shortcuts', label: 'Keyboard shortcuts', shortcut: '?', onSelect: onCommandPalette },
            ...STUDIO_THEMES.map((entry) => ({
              id: `theme-${entry.id}`,
              label: `Theme: ${entry.name}`,
              icon: theme === entry.id ? <IconCheck size={14} /> : undefined,
              onSelect: () => {
                const applied = applyStudioTheme(entry.id);
                setTheme(applied);
                toast(`Theme: ${entry.name}`);
              },
            })),
          ]}
        >
          <IconButton label="More project actions" size="sm" icon={<IconMore size={16} />} />
        </Menu>
        <Button variant="primary" size="sm" iconLeft={<IconExport size={14} />} onClick={onOpenExport}>
          Render
        </Button>
      </div>
    </header>
  );
}