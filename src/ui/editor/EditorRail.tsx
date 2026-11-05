import type { ComponentType } from 'react';
import { Tooltip } from '@/ui/primitives';
import type { IconProps } from '@/ui/icons';
import {
  IconAgent,
  IconCaptions,
  IconFilm,
  IconHistory,
  IconMotion,
  IconSettings,
  IconTransition,
  IconWand,
} from '@/ui/icons';
import './editor.css';

export type EditorPanelId = 'media' | 'autoedit' | 'agent' | 'motion' | 'captions' | 'transitions';

interface RailItem {
  id: EditorPanelId | 'history' | 'settings';
  label: string;
  icon: ComponentType<IconProps>;
}

const TOOLS: RailItem[] = [
  { id: 'media', label: 'Media', icon: IconFilm },
  { id: 'autoedit', label: 'Auto Edit', icon: IconWand },
  { id: 'agent', label: 'Agent', icon: IconAgent },
  { id: 'motion', label: 'Motion', icon: IconMotion },
  { id: 'captions', label: 'Captions', icon: IconCaptions },
  { id: 'transitions', label: 'Transitions', icon: IconTransition },
];

export interface EditorRailProps {
  active: EditorPanelId;
  onChange: (id: EditorPanelId) => void;
  onOpenSettings?: () => void;
  onOpenHistory?: () => void;
}

/**
 * Vertical tool rail. This is the editor's real tablist: five panels, settings
 * and history at the floor. Tooltips on the right, no hover-only actions.
 */
export function EditorRail({ active, onChange, onOpenSettings, onOpenHistory }: EditorRailProps) {
  return (
    <nav className="edrail" aria-label="Editor panels">
      <div className="edrail__group" role="tablist" aria-orientation="vertical" aria-label="Editing tools">
        {TOOLS.map((tool) => {
          const Glyph = tool.icon;
          const selected = active === tool.id;
          return (
            <Tooltip key={tool.id} label={tool.label} side="right">
              <button
                type="button"
                role="tab"
                aria-selected={selected}
                aria-label={tool.label}
                aria-controls="ed-panel"
                className={`edrail__btn ${selected ? 'is-active' : ''}`.trim()}
                onClick={() => onChange(tool.id as EditorPanelId)}
              >
                <Glyph size={19} />
              </button>
            </Tooltip>
          );
        })}
      </div>

      <div className="edrail__floor">
        <Tooltip label="History — M2" side="right">
          <button type="button" className="edrail__btn" aria-label="History" onClick={onOpenHistory}>
            <IconHistory size={18} />
          </button>
        </Tooltip>
        <Tooltip label="Settings" side="right">
          <button type="button" className="edrail__btn" aria-label="Settings" onClick={onOpenSettings}>
            <IconSettings size={18} />
          </button>
        </Tooltip>
        <span className="edrail__build t-mono" aria-hidden="true">
          M1
        </span>
      </div>
    </nav>
  );
}
