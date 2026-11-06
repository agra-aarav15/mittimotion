import { useState } from 'react';
import {
  Button,
  Tag,
  useToast,
} from '@/ui/primitives';
import {
  IconFilm,
  IconImport,
  IconWand,
} from '@/ui/icons';
import {
  MASTER_STYLES,
  runMasterAutoEdit,
  type MasterEditStyleId,
} from '@/ai/masterEdit';
import { useEditorStore } from '@/core/store';
import { pickAndImportMedia } from '@/ui/media/pickAndImport';

export interface AutoEditPanelProps {
  onOpenAutoEdit?: () => void;
}

export function AutoEditPanel({ onOpenAutoEdit }: AutoEditPanelProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const addMedia = useEditorStore((s) => s.addMedia);
  const applyEditPlan = useEditorStore((s) => s.applyEditPlan);
  const [selectedStyle, setSelectedStyle] = useState<MasterEditStyleId>('viral-beat-sync');
  const [isApplying, setIsApplying] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const videoAssets = project.media.filter((m) => m.kind === 'video');

  const handleImport = async () => {
    setIsImporting(true);
    try {
      const { imported, failed } = await pickAndImportMedia();
      if (imported.length > 0) {
        addMedia(imported);
        toast({ message: `Imported ${imported.length} file(s).`, tone: 'success' });
      }
      if (failed.length > 0) {
        toast({ message: `Could not import ${failed[0].name}`, tone: 'danger' });
      }
    } finally {
      setIsImporting(false);
    }
  };

  const handleQuickCut = async (styleId: MasterEditStyleId) => {
    if (videoAssets.length === 0) {
      toast({ message: 'Import video footage first before generating a cut.', tone: 'default' });
      return;
    }
    setIsApplying(true);
    try {
      const res = await runMasterAutoEdit(project, { styleId });
      const outcome = applyEditPlan(res.plan);
      if (outcome.ok) {
        toast({ message: `Edit applied: ${res.summary}`, tone: 'success' });
      } else {
        toast(`Edit plan issues: ${outcome.issues.join('; ')}`);
      }
    } catch (e) {
      toast({ message: `Failed to cut: ${e instanceof Error ? e.message : String(e)}`, tone: 'danger' });
    } finally {
      setIsApplying(false);
    }
  };

  return (
    <div className="panelstack">
      <div className="conncard">
        <div className="conncard__row">
          <IconWand size={15} />
          <p className="conncard__title">Sequence Generator</p>
          <Tag tone="outline">Grammar engine</Tag>
        </div>
        <p className="conncard__note">
          Intelligent cutting, beat-sync pacing, J/L audio leads, and motion callouts. Runs offline with local film grammar or free AI models.
        </p>
        <Button
          variant="secondary"
          size="sm"
          iconLeft={<IconWand size={14} />}
          onClick={onOpenAutoEdit}
        >
          Open Generator Studio
        </Button>
      </div>

      {videoAssets.length === 0 ? (
        <div className="panelvoid">
          <p className="panelvoid__title">No footage to edit</p>
          <p className="panelvoid__body">
            Auto-edit requires video files to detect cuts, acoustic beats, and speech.
          </p>
          <div style={{ marginTop: '12px' }}>
            <Button
              variant="dashed"
              size="sm"
              block
              iconLeft={<IconImport size={14} />}
              disabled={isImporting}
              onClick={handleImport}
            >
              {isImporting ? 'Importing…' : 'Import video files'}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="panel-blockhead">
            <span className="t-eyebrow">Editing styles</span>
            <span className="t-meta">{videoAssets.length} clips available</span>
          </div>

          <div className="aestyle-mini-list">
            {(Object.keys(MASTER_STYLES) as MasterEditStyleId[]).map((id) => {
              const desc = MASTER_STYLES[id];
              const isSelected = selectedStyle === id;
              return (
                <div
                  key={id}
                  className={`aestyle-mini ${isSelected ? 'is-selected' : ''}`}
                  onClick={() => setSelectedStyle(id)}
                >
                  <div className="aestyle-mini__head">
                    <span className="aestyle-mini__name">{desc.name}</span>
                    <span className="aestyle-mini__tag t-mono">{desc.recommendedAspect}</span>
                  </div>
                  <p className="aestyle-mini__desc">{desc.tagline}</p>
                  <div className="aestyle-mini__actions">
                    <Button
                      variant={isSelected ? 'primary' : 'ghost'}
                      size="sm"
                      disabled={isApplying}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleQuickCut(id);
                      }}
                    >
                      {isApplying && isSelected ? 'Assembling…' : 'Apply style'}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
