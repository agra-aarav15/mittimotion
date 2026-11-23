import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import type { UiAsset, UiClip } from '@/ui/mock';
import type { IconProps } from '@/ui/icons';
import {
  IconAudio,
  IconChevronLeft,
  IconFilm,
  IconLayers,
  IconMotion,
  IconText,
  IconWand,
} from '@/ui/icons';
import { useToast } from '@/ui/primitives';
import { getMotionCatalog } from '@/motion/catalog';
import { EFFECTS, TITLES, ELEMENTS, LAYOUTS, LOOKS } from '@/core/catalog';
import type { EditOp } from '@/core/types';
import {
  MediaPanel,
  AudioPanel,
  CaptionsPanel,
  TransitionsPanel,
  MotionPanel,
  TitlesBrowser,
  EffectsBrowser,
  LooksBrowser,
  ElementsBrowser,
  LayoutsBrowser,
} from './panels';
import { AiDirectorPanel } from './panels/AiDirectorPanel';
import { MotionReelStudioPanel } from './panels/MotionReelStudioPanel';
import { CodeStudioPanel } from './panels/CodeStudioPanel';
import { REAL_TRANSITIONS } from './panels/TransitionsPanel';
import { setMarkers, useEditorStore } from '@/core/store';
import './editor.css';
import './dock.css';

/* ---------------------------------------------------------------------------
 * The dock's identity: six primary workspaces, each with the sub-pills that
 * reach every creative panel the editor has.
 * ------------------------------------------------------------------------- */

export type EditorPanelId = 'media' | 'ai' | 'audio' | 'text' | 'effects' | 'motion';

/** Workspace ids the v2 rail used. Accepted, mapped, never rendered. */
export type LegacyEditorPanelId = 'titles' | 'captions' | 'transitions' | 'elements' | 'split' | 'code';

export type AnyEditorPanelId = EditorPanelId | LegacyEditorPanelId;

const LEGACY_PANEL_IDS: readonly LegacyEditorPanelId[] = [
  'titles',
  'captions',
  'transitions',
  'elements',
  'split',
  // Not a v2 id: a stable alias for the Motion workspace's Code Studio sub-pill,
  // so an external caller (e.g. the Inspector's "Edit in Code Studio" button)
  // can address that tab without depending on the sub-pill state.
  'code',
];

function isLegacyPanelId(id: AnyEditorPanelId): id is LegacyEditorPanelId {
  return (LEGACY_PANEL_IDS as readonly string[]).includes(id);
}

/** One sub-pill inside a grouped workspace. */
interface DockSubTab {
  id: string;
  label: string;
}

/** Sub-pills per primary workspace; ungrouped workspaces have none. */
const SUB_TABS: Record<EditorPanelId, DockSubTab[]> = {
  media: [],
  ai: [],
  audio: [],
  text: [
    { id: 'titles', label: 'Titles' },
    { id: 'captions', label: 'Captions' },
  ],
  effects: [
    { id: 'effects', label: 'Effects' },
    { id: 'transitions', label: 'Transitions' },
    { id: 'looks', label: 'Color Looks' },
  ],
  motion: [
    { id: 'reel-studio', label: 'AI Reel Studio' },
    { id: 'code-studio', label: 'Code Studio' },
    { id: 'motion', label: 'Motion Templates' },
    { id: 'elements', label: 'Shapes & Elements' },
    { id: 'layouts', label: 'Split Layouts' },
  ],
};

/** The sub-pill a workspace opens on. */
const DEFAULT_SUB: Record<EditorPanelId, string> = {
  media: '',
  ai: '',
  audio: '',
  text: 'titles',
  effects: 'effects',
  motion: 'reel-studio',
};

/** Full workspace names, for the drawer header. */
const PRIMARY_LABEL: Record<EditorPanelId, string> = {
  media: 'Media',
  ai: 'AI Director',
  audio: 'Audio',
  text: 'Text',
  effects: 'Effects',
  motion: 'Motion',
};

const LEGACY_TARGETS: Record<LegacyEditorPanelId, { primary: EditorPanelId; sub: string }> = {
  titles: { primary: 'text', sub: 'titles' },
  captions: { primary: 'text', sub: 'captions' },
  transitions: { primary: 'effects', sub: 'transitions' },
  elements: { primary: 'motion', sub: 'elements' },
  split: { primary: 'motion', sub: 'layouts' },
  code: { primary: 'motion', sub: 'code-studio' },
};

/**
 * Map any accepted id — current or v2 legacy — onto the workspace that owns it
 * and the sub-pill it should open. `CommandPalette`, `EditorIntent` and any
 * external caller can keep saying `'titles'` / `'split'` and land correctly.
 */
export function resolvePanelId(id: AnyEditorPanelId): { primary: EditorPanelId; sub: string } {
  if (isLegacyPanelId(id)) return LEGACY_TARGETS[id];
  return { primary: id, sub: DEFAULT_SUB[id] };
}

/**
 * The six rail workspaces, in the order a cutting session uses them: what you
 * have, what the AI can do with it, the sound, then everything you lay on top.
 */
export const LIBRARY_TABS: Array<{
  id: EditorPanelId;
  label: string;
  hint: string;
  icon: ComponentType<IconProps>;
}> = [
  { id: 'media', label: 'Media', hint: 'Project bin and timeline inserts', icon: IconFilm },
  { id: 'ai', label: 'AI', hint: 'AI Director — prompt, viral clips, styles', icon: IconWand },
  { id: 'audio', label: 'Audio', hint: 'Music, voice, mixer and beats', icon: IconAudio },
  { id: 'text', label: 'Text', hint: 'Titles and captions', icon: IconText },
  { id: 'effects', label: 'Effects', hint: 'Effects, transitions and color looks', icon: IconLayers },
  { id: 'motion', label: 'Motion', hint: 'Motion graphics, shapes and split layouts', icon: IconMotion },
];

export interface EditorLeftPanelProps {
  active: AnyEditorPanelId;
  onChange?: (id: AnyEditorPanelId) => void;
  assets: UiAsset[];
  clips: UiClip[];
  selectedAssetId?: string;
  playhead: number;
  fps: number;
  beats?: number[];
  onSelectAsset?: (assetId: string) => void;
  onOpenSettings?: () => void;
  onOpenMotionStudio?: () => void;
  onOpenCaptions?: () => void;
  onOpenAutoEdit?: () => void;
  /** closes the drawer back to the rail; the rail item stays active */
  onCollapse?: () => void;
  /** opens the full AutoCut studio from the AI Director */
  onOpenAutoCutStudio?: () => void;
  /** publishes detected beats so the timeline markers update */
  onBeats?: (beats: number[]) => void;
  /** prompt handed in from Home or an intent; `nonce` re-applies a repeat */
  aiPrompt?: { text: string; nonce: number } | null;
  /** bump to force the AI Director to re-read provider readiness */
  aiRefreshKey?: number;
}

/**
 * Left drawer: a 40px header (workspace name + collapse control), a segmented
 * sub-pill row for grouped workspaces, then the contextual panel body. The
 * workspace dock itself lives in `EditorRail`; this panel holds no rail of its
 * own and every panel here is reachable from the six docks above it.
 */
export function EditorLeftPanel({
  active,
  onChange,
  assets,
  clips,
  selectedAssetId,
  playhead,
  fps,
  beats,
  onSelectAsset,
  onOpenSettings,
  onOpenMotionStudio,
  onOpenCaptions,
  onOpenAutoEdit,
  onCollapse,
  onOpenAutoCutStudio,
  onBeats,
  aiPrompt,
  aiRefreshKey,
}: EditorLeftPanelProps) {
  const { toast } = useToast();
  const addMediaClip = useEditorStore((s) => s.addMediaClip);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);
  const setClipGrade = useEditorStore((s) => s.setClipGrade);
  const selectClip = useEditorStore((s) => s.selectClip);
  const selectedClipIds = useEditorStore((s) => s.selection.clipIds);
  const project = useEditorStore((s) => s.project);

  const resolved = resolvePanelId(active);
  const primary = resolved.primary;
  const subs = SUB_TABS[primary];

  // The drawer owns which sub-pill is showing. An external legacy id (or a new
  // intent) re-points it; a plain primary id leaves the user's choice alone.
  const [sub, setSub] = useState(() => resolved.sub);
  const lastPrimary = useRef(primary);
  useEffect(() => {
    if (primary !== lastPrimary.current) {
      lastPrimary.current = primary;
      setSub(resolved.sub);
      return;
    }
    if (isLegacyPanelId(active)) setSub(resolved.sub);
  }, [active, primary, resolved.sub]);

  const activeSub = subs.some((entry) => entry.id === sub) ? sub : (subs[0]?.id ?? '');

  const motionCount = useMemo(() => getMotionCatalog().length, []);

  const selectedClips = useMemo(
    () => project.clips.filter((clip) => selectedClipIds.includes(clip.id)),
    [project.clips, selectedClipIds],
  );
  const activeEffectIds = useMemo(
    () => [...new Set(selectedClips.flatMap((clip) => (clip.effects ?? []).map((effect) => effect.effectId)))],
    [selectedClips],
  );
  const activeLook = selectedClips[0]?.grade?.look ?? null;

  /** Every panel edit goes through the validated, undoable transaction path. */
  const runPlan = useCallback(
    (summary: string, ops: EditOp[]) => {
      if (ops.length === 0) return false;
      const result = applyEditPlan({ planVersion: 1, summary, ops });
      if (!result.ok) {
        toast({ message: result.issues[0] ?? 'That edit could not be applied.', tone: 'danger' });
        return false;
      }
      toast({ message: `${summary} — undo once to revert.`, tone: 'success' });
      return true;
    },
    [applyEditPlan, toast],
  );

  const requireSelection = useCallback(
    (what: string): boolean => {
      if (selectedClipIds.length > 0) return true;
      toast({ message: `Select a clip first — ${what} applies to the selected clip.`, tone: 'default' });
      return false;
    },
    [selectedClipIds.length, toast],
  );

  const selectSub = (next: string) => {
    setSub(next);
    onChange?.(primary);
  };

  const count: number | undefined =
    primary === 'media'
      ? assets.length
      : primary === 'audio'
        ? assets.filter((asset) => asset.kind === 'audio').length
        : primary === 'text'
          ? activeSub === 'captions'
            ? clips.filter((clip) => clip.kind === 'caption').length
            : TITLES.length
          : primary === 'effects'
            ? activeSub === 'transitions'
              ? REAL_TRANSITIONS.length
              : activeSub === 'looks'
                ? LOOKS.length
                : EFFECTS.length
            : primary === 'motion'
              ? activeSub === 'elements'
                ? ELEMENTS.length
                : activeSub === 'layouts'
                  ? LAYOUTS.length
                  : activeSub === 'motion'
                    ? motionCount
                    : undefined
              : undefined;

  return (
    <aside className="edpanel" id="ed-panel" aria-label={`${PRIMARY_LABEL[primary]} panel`}>
      <div className="edpanel__head">
        <h2 className="edpanel__title">{PRIMARY_LABEL[primary]}</h2>
        {count != null ? <span className="edpanel__count t-num">{String(count).padStart(2, '0')}</span> : null}
        <span className="u-spacer" />
        <button
          type="button"
          className="edpanel__collapse"
          aria-label="Collapse panel"
          title="Collapse panel"
          onClick={onCollapse}
        >
          <IconChevronLeft size={15} />
        </button>
      </div>

      {subs.length > 1 ? (
        <div className="dock__seg" role="tablist" aria-label={`${PRIMARY_LABEL[primary]} panels`}>
          {subs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={activeSub === entry.id}
              className={`dock__seg-btn ${activeSub === entry.id ? 'is-active' : ''}`.trim()}
              onClick={() => selectSub(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="edpanel__body" id="ed-panel-body">
        {primary === 'media' ? (
          <MediaPanel
            assets={assets}
            selectedAssetId={selectedAssetId}
            onSelectAsset={onSelectAsset}
            onAddMediaClip={(mediaId) => addMediaClip(mediaId, playhead)}
          />
        ) : null}

        {primary === 'ai' ? (
          <AiDirectorPanel
            playhead={playhead}
            fps={fps}
            beats={beats}
            initialPrompt={aiPrompt?.text}
            promptNonce={aiPrompt?.nonce}
            refreshKey={aiRefreshKey}
            onOpenSettings={onOpenSettings}
            onOpenAutoCutStudio={onOpenAutoCutStudio}
            onOpenAutoEdit={onOpenAutoEdit}
            onOpenMotionStudio={onOpenMotionStudio}
            onOpenCaptions={onOpenCaptions}
            onBeats={onBeats}
          />
        ) : null}

        {primary === 'audio' ? (
          <AudioPanel
            onSelectClip={(clipId) => selectClip(clipId)}
            onWriteMarkers={(markers, mode) => {
              const written = setMarkers(markers, mode);
              toast({
                message: written ? `Wrote ${markers.length} markers.` : 'No markers to write.',
                tone: written ? 'success' : 'default',
              });
            }}
          />
        ) : null}

        {primary === 'text' && activeSub === 'titles' ? (
          <TitlesBrowser
            playhead={playhead}
            onInsert={(title, duration) =>
              runPlan(`Add title "${title.name}"`, [
                {
                  op: 'add_title',
                  titleId: title.id,
                  start: playhead,
                  duration,
                  text: title.sampleText,
                },
              ])
            }
          />
        ) : null}

        {primary === 'text' && activeSub === 'captions' ? (
          <CaptionsPanel fps={fps} onOpenCaptions={onOpenCaptions} onOpenSettings={onOpenSettings} />
        ) : null}

        {primary === 'effects' && activeSub === 'effects' ? (
          <EffectsBrowser
            hasSelection={selectedClipIds.length > 0}
            activeEffectIds={activeEffectIds}
            onAdd={(effectId) => {
              if (!requireSelection('an effect')) return;
              const amount = EFFECTS.find((effect) => effect.id === effectId)?.defaultAmount ?? 0.5;
              runPlan(
                `Add ${EFFECTS.find((effect) => effect.id === effectId)?.name ?? effectId}`,
                selectedClipIds.map(
                  (clipId): EditOp => ({ op: 'add_effect', clipId, effectId, amount }),
                ),
              );
            }}
            onRemove={(effectId) => {
              if (!requireSelection('removing an effect')) return;
              const name = EFFECTS.find((effect) => effect.id === effectId)?.name ?? effectId;
              runPlan(
                `Remove ${name}`,
                selectedClipIds.map(
                  (clipId): EditOp => ({ op: 'remove_effect', clipId, effectId }),
                ),
              );
            }}
          />
        ) : null}

        {primary === 'effects' && activeSub === 'transitions' ? <TransitionsPanel /> : null}

        {primary === 'effects' && activeSub === 'looks' ? (
          <LooksBrowser
            hasSelection={selectedClipIds.length > 0}
            activeLook={activeLook}
            onApply={(lookId) => {
              if (!requireSelection('a color look')) return;
              const look = LOOKS.find((entry) => entry.id === lookId);
              if (!look) return;
              let applied = 0;
              for (const clipId of selectedClipIds) {
                if (setClipGrade(clipId, { ...look.grade, look: look.id })) applied += 1;
              }
              toast({
                message:
                  applied > 0
                    ? `${look.name} — undo once to revert.`
                    : 'That look could not be applied to this selection.',
                tone: applied > 0 ? 'success' : 'danger',
              });
            }}
          />
        ) : null}

        {primary === 'motion' && activeSub === 'reel-studio' ? (
          <MotionReelStudioPanel
            playhead={playhead}
            fps={fps}
            initialPrompt={aiPrompt?.text}
            promptNonce={aiPrompt?.nonce}
            onOpenCodeStudio={() => selectSub('code-studio')}
          />
        ) : null}

        {primary === 'motion' && activeSub === 'code-studio' ? (
          <CodeStudioPanel playhead={playhead} fps={fps} onOpenReelStudio={() => selectSub('reel-studio')} />
        ) : null}

        {primary === 'motion' && activeSub === 'motion' ? <MotionPanel onOpenMotionStudio={onOpenMotionStudio} /> : null}

        {primary === 'motion' && activeSub === 'elements' ? (
          <ElementsBrowser
            playhead={playhead}
            onInsert={(element) =>
              runPlan(`Add ${element.name}`, [
                {
                  op: 'add_shape',
                  shape: element.shape,
                  start: playhead,
                  duration: element.defaultDuration,
                  label: element.name,
                },
              ])
            }
          />
        ) : null}

        {primary === 'motion' && activeSub === 'layouts' ? (
          <LayoutsBrowser
            selectionCount={selectedClipIds.length}
            onApply={(layoutId) => {
              const layout = LAYOUTS.find((item) => item.id === layoutId);
              if (!layout) return false;
              return runPlan(`Split screen: ${layout.name}`, [
                { op: 'split_screen', layoutId, clipIds: selectedClipIds.slice(0, layout.slots) },
              ]);
            }}
          />
        ) : null}
      </div>
    </aside>
  );
}