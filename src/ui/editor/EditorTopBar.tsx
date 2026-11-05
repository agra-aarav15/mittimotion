import { Button, IconButton, Menu, Tag, Tooltip } from '@/ui/primitives';
import { useToast } from '@/ui/primitives';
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
  onBackToLibrary?: () => void;
  onOpenExport?: () => void;
  onOpenAutoEdit?: () => void;
  onCommandPalette?: () => void;
}

/**
 * Editor top bar: identity on the left, history in the middle, output on the
 * right. Undo/redo are visually present but honestly not wired yet — clicking
 * says so instead of pretending to work.
 */
export function EditorTopBar({
  projectName,
  aspectLabel,
  resolution,
  fps,
  onBackToLibrary,
  onOpenExport,
  onOpenAutoEdit,
  onCommandPalette,
}: EditorTopBarProps) {
  const { toast } = useToast();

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
        <Tooltip label="Undo — editor core (M2)" side="bottom">
          <IconButton label="Undo" icon={<IconUndo size={17} />} onClick={() => toast('Undo arrives with the editor core (M2).')} />
        </Tooltip>
        <Tooltip label="Redo — editor core (M2)" side="bottom">
          <IconButton label="Redo" icon={<IconRedo size={17} />} onClick={() => toast('Redo arrives with the editor core (M2).')} />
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
        <span className="edtop__status t-meta">preview build</span>
        <Button variant="primary" size="sm" iconLeft={<IconExport size={14} />} onClick={onOpenExport}>
          Export
        </Button>
        <Menu
          label="Project actions"
          align="end"
          items={[
            { id: 'settings', label: 'Project settings', shortcut: '⇧P', onSelect: () => toast('Project settings land with the editor core (M2).') },
            { id: 'save', label: 'Save project', shortcut: 'Ctrl S', onSelect: () => toast('Project save lands with the editor core (M2).') },
            { id: 'copy', label: 'Save a copy', onSelect: () => toast('Project save lands with the editor core (M2).') },
            { kind: 'separator', id: 'sep1' },
            { id: 'shortcuts', label: 'Keyboard shortcuts', shortcut: '?', onSelect: () => toast('Shortcut reference lands with the command palette.') },
          ]}
        >
          <IconButton label="More project actions" icon={<IconMore size={17} />} />
        </Menu>
      </div>
    </header>
  );
}
