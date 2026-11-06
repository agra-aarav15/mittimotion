import { useMemo } from 'react';
import type { UiAsset, UiClip } from '@/ui/mock';
import type { EditorPanelId } from './EditorRail';
import { getMotionCatalog } from '@/motion/catalog';
import {
  MediaPanel,
  AutoEditPanel,
  AgentPanel,
  MotionPanel,
  CaptionsPanel,
  TransitionsPanel,
} from './panels';
import { REAL_TRANSITIONS } from './panels/TransitionsPanel';
import './editor.css';

export interface EditorLeftPanelProps {
  active: EditorPanelId;
  assets: UiAsset[];
  clips: UiClip[];
  selectedAssetId?: string;
  playhead: number;
  fps: number;
  onSelectAsset?: (assetId: string) => void;
  onOpenSettings?: () => void;
  onOpenMotionStudio?: () => void;
  onOpenCaptions?: () => void;
  onOpenAutoEdit?: () => void;
}

const PANEL_META: Record<EditorPanelId, { title: string; hint: string }> = {
  media: { title: 'Media', hint: 'Project bin' },
  autoedit: { title: 'Auto Edit', hint: 'Sequence styles' },
  agent: { title: 'Agent', hint: 'Plan & assist' },
  motion: { title: 'Motion', hint: 'Graphic overlays' },
  captions: { title: 'Captions', hint: 'Speech to text' },
  transitions: { title: 'Transitions', hint: 'Between clips' },
};

/**
 * Editor left panel: contextual sidebar hosting media bin, auto-editor,
 * AI planning agent, motion graphics, captions, and transitions.
 */
export function EditorLeftPanel({
  active,
  assets,
  clips,
  selectedAssetId,
  playhead,
  fps,
  onSelectAsset,
  onOpenSettings,
  onOpenMotionStudio,
  onOpenCaptions,
  onOpenAutoEdit,
}: EditorLeftPanelProps) {
  const meta = PANEL_META[active];
  const motionCount = useMemo(() => getMotionCatalog().length, []);

  const count =
    active === 'media'
      ? assets.length
      : active === 'motion'
        ? motionCount
        : active === 'captions'
          ? clips.filter((c) => c.kind === 'caption').length
          : active === 'transitions'
            ? REAL_TRANSITIONS.length
            : undefined;

  return (
    <aside className="edpanel" id="ed-panel" aria-label={`${meta.title} panel`}>
      <div className="edpanel__head">
        <div className="edpanel__titles">
          <p className="t-eyebrow">{meta.hint}</p>
          <h2 className="edpanel__title">{meta.title}</h2>
        </div>
        {count != null ? (
          <span className="edpanel__count t-num">{String(count).padStart(2, '0')}</span>
        ) : null}
      </div>

      <div className="edpanel__body">
        {active === 'media' ? (
          <MediaPanel
            assets={assets}
            selectedAssetId={selectedAssetId}
            onSelectAsset={onSelectAsset}
          />
        ) : null}

        {active === 'autoedit' ? (
          <AutoEditPanel onOpenAutoEdit={onOpenAutoEdit} />
        ) : null}

        {active === 'agent' ? (
          <AgentPanel
            playhead={playhead}
            fps={fps}
            onOpenSettings={onOpenSettings}
            onOpenAutoEdit={onOpenAutoEdit}
            onOpenMotionStudio={onOpenMotionStudio}
            onOpenCaptions={onOpenCaptions}
          />
        ) : null}

        {active === 'motion' ? (
          <MotionPanel onOpenMotionStudio={onOpenMotionStudio} />
        ) : null}

        {active === 'captions' ? (
          <CaptionsPanel
            fps={fps}
            onOpenCaptions={onOpenCaptions}
            onOpenSettings={onOpenSettings}
          />
        ) : null}

        {active === 'transitions' ? <TransitionsPanel /> : null}
      </div>
    </aside>
  );
}
