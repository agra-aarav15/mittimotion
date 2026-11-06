import { Button, IconButton, Menu, Tag, Tooltip } from '@/ui/primitives';
import { useToast } from '@/ui/primitives';
import { useEditorStore } from '@/core/store';
import { shortcutHint } from '@/ui/shell/ScreenChrome';
import {
  IconArrowLeft,
  IconExport,
  IconMore,
  IconRedo,
  IconUndo,
  IconWand,
} from '@/ui/icons';
import './editor.css';

export interface EditorTopBarProps {
  projectName: string;
  aspectLabel: string;
  resolution: string;
  fps: number;
  dirty?: boolean;
  onBackToLibrary?: () => void;
  onOpenExport?: () => void;
  onOpenAutoEdit?: () => void;
  onSave?: () => void;
  onCommandPalette?: () => void;
}

/**
 * Editor top bar: identity on the left, history in the middle, output on the
 * right. Undo/redo are wired to the store's command history — each button
 * reflects canUndo/canRedo, and a no-op reports "Nothing to undo/redo."
 */
export function EditorTopBar({
  projectName,
  aspectLabel,
  resolution,
  fps,
  dirty = false,
  onBackToLibrary,
  onOpenExport,
  onOpenAutoEdit,
  onSave,
  onCommandPalette,
}: EditorTopBarProps) {
  const { toast } = useToast();
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const canUndo = useEditorStore((s) => s.history.index >= 0);
  const canRedo = useEditorStore((s) => s.history.index < s.history.entries.length - 1);

  return (
    <header className="edtop">
      <div className="edtop__left">
        <IconButton
          label="Back to library"
          tooltip="Library"
          tooltipSide="bottom"
          icon={<IconArrowLeft size={17} />}
          onClick={onBackToLibrary}
        />
        <span className="edtop__divider" aria-hidden="true" />
        <div className="edtop__identity">
          <h1 className="edtop__name" title={projectName}>
            {projectName}
          </h1>
          <p className="edtop__meta t-mono">
            {aspectLabel} · {resolution} · {fps} fps
          </p>
        </div>
        <Tag tone="outline">local</Tag>
      </div>

      <div className="edtop__center">
        <Tooltip label="Undo (Ctrl+Z)" side="bottom">
          <IconButton
            label="Undo"
            icon={<IconUndo size={17} />}
            disabled={!canUndo}
            onClick={() => {
              if (!undo()) toast('Nothing to undo.');
            }}
          />
        </Tooltip>
        <Tooltip label="Redo (Ctrl+Shift+Z)" side="bottom">
          <IconButton
            label="Redo"
            icon={<IconRedo size={17} />}
            disabled={!canRedo}
            onClick={() => {
              if (!redo()) toast('Nothing to redo.');
            }}
          />
        </Tooltip>
      </div>

      <div className="edtop__right">
        <Button
          variant="secondary"
          size="sm"
          className="edtop__autoedit-btn"
          iconLeft={<IconWand size={14} />}
          onClick={onOpenAutoEdit}
        >
          Auto-Edit
        </Button>
        <button type="button" className="edtop__cmd" onClick={onCommandPalette} aria-label={`Command palette (${shortcutHint()})`}>
          <kbd className="mm-kbd">{shortcutHint()}</kbd>
        </button>
        <span className="edtop__status t-meta">{dirty ? 'unsaved changes' : 'saved locally'}</span>
        <Button variant="primary" size="sm" iconLeft={<IconExport size={14} />} onClick={onOpenExport}>
          Export
        </Button>
        <Menu
          label="Project actions"
          align="end"
          items={[
            { id: 'save', label: 'Save project', shortcut: 'Ctrl S', onSelect: () => onSave?.() },
            { kind: 'separator', id: 'sep1' },
            { id: 'shortcuts', label: 'Keyboard shortcuts', shortcut: '?', onSelect: onCommandPalette },
          ]}
        >
          <IconButton label="More project actions" icon={<IconMore size={17} />} />
        </Menu>
      </div>
    </header>
  );
}
