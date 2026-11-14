import { useMemo, useState } from 'react';
import type { ComponentType } from 'react';
import {
  Button,
  FrameStill,
  formatDuration,
  useToast,
} from '@/ui/primitives';
import {
  IconAudio,
  IconFilm,
  IconImage,
  IconImport,
  IconSearch,
} from '@/ui/icons';
import type { IconProps } from '@/ui/icons';
import type { UiAsset } from '@/ui/mock';
import { useEditorStore } from '@/core/store';
import { importRawFiles, pickAndImportMedia } from '@/ui/media/pickAndImport';

export interface MediaPanelProps {
  assets: UiAsset[];
  selectedAssetId?: string;
  onSelectAsset?: (id: string) => void;
  onAddMediaClip?: (mediaId: string) => void;
}

function assetGlyph(kind: UiAsset['kind']): ComponentType<IconProps> {
  if (kind === 'audio') return IconAudio;
  if (kind === 'image') return IconImage;
  return IconFilm;
}

export function MediaPanel({
  assets,
  selectedAssetId,
  onSelectAsset,
  onAddMediaClip,
}: MediaPanelProps) {
  const { toast } = useToast();
  const addMedia = useEditorStore((s) => s.addMedia);
  const [query, setQuery] = useState('');
  const [importing, setImporting] = useState(false);
  const filtered = useMemo(
    () => assets.filter((asset) => asset.name.toLowerCase().includes(query.trim().toLowerCase())),
    [assets, query],
  );

  function handleDragStart(e: React.DragEvent, assetId: string) {
    e.dataTransfer.setData('application/mitti-media-id', assetId);
    e.dataTransfer.effectAllowed = 'copy';
  }

  async function handleImport() {
    setImporting(true);
    try {
      const { imported, failed, cancelled } = await pickAndImportMedia();
      if (cancelled) return;
      if (imported.length > 0) {
        addMedia(imported);
        toast(
          imported.length === 1
            ? `Imported ${imported[0].name}.`
            : { message: `Imported ${imported.length} files.`, tone: 'success' },
        );
      }
      if (failed.length > 0) {
        toast({
          message:
            failed.length === 1
              ? `Could not import ${failed[0].name}: ${failed[0].message}`
              : `${failed.length} files could not be imported.`,
          tone: 'danger',
        });
      }
    } catch (error) {
      toast({
        message: `Import failed: ${error instanceof Error ? error.message : String(error)}`,
        tone: 'danger',
      });
    } finally {
      setImporting(false);
    }
  }

  async function handleDropFiles(e: React.DragEvent) {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    setImporting(true);
    try {
      const { imported, failed } = await importRawFiles(files);
      if (imported.length > 0) {
        addMedia(imported);
        toast({
          message:
            imported.length === 1
              ? `Imported ${imported[0].name}.`
              : `Imported ${imported.length} files.`,
          tone: 'success',
        });
      }
      if (failed.length > 0) {
        toast({ message: `Could not import ${failed[0].name}: ${failed[0].message}`, tone: 'danger' });
      }
    } finally {
      setImporting(false);
    }
  }

  return (
    <div
      className="panelstack"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }
      }}
      onDrop={handleDropFiles}
    >
      <div className="edsearch">
        <IconSearch size={14} />
        <input
          className="edsearch__input"
          type="search"
          placeholder="Search media"
          aria-label="Search media"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      <Button
        variant="dashed"
        block
        iconLeft={<IconImport size={15} />}
        disabled={importing}
        onClick={handleImport}
      >
        {importing ? 'Importing…' : 'Import media'}
      </Button>

      <div className="panel-blockhead">
        <span className="t-eyebrow">Project media</span>
        <span className="t-meta">{String(filtered.length).padStart(2, '0')}</span>
      </div>

      {filtered.length === 0 ? (
        <div className="panelvoid">
          <p className="panelvoid__title">Nothing matches.</p>
          <p className="panelvoid__body">Clear the search, or import footage from this device.</p>
        </div>
      ) : (
        <ul className="medialist">
          {filtered.map((asset) => {
            const Glyph = assetGlyph(asset.kind);
            const selected = asset.id === selectedAssetId;
            return (
              <li key={asset.id} draggable onDragStart={(e) => handleDragStart(e, asset.id)}>
                <div
                  role="button"
                  tabIndex={0}
                  className={`mediaitem ${selected ? 'is-selected' : ''}`.trim()}
                  aria-pressed={selected}
                  onClick={() => onSelectAsset?.(asset.id)}
                  onDoubleClick={() => onAddMediaClip?.(asset.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onSelectAsset?.(asset.id);
                  }}
                >
                  <span className="mediaitem__thumb" aria-hidden="true">
                    {asset.thumbnailDataUrl ? (
                      <img src={asset.thumbnailDataUrl} alt="" className="mediaitem__thumbimg" />
                    ) : (
                      <FrameStill seed={asset.seed} />
                    )}
                    <span className="mediaitem__kind">
                      <Glyph size={10} />
                    </span>
                  </span>
                  <span className="mediaitem__main">
                    <span className="mediaitem__name">{asset.name}</span>
                    <span className="mediaitem__meta t-mono">
                      {asset.kind === 'image'
                        ? `${asset.width} × ${asset.height} · still`
                        : `${asset.width ? `${asset.width} × ${asset.height} · ` : ''}${asset.videoCodec ?? asset.audioCodec ?? asset.kind}`}
                    </span>
                  </span>
                  <span className="mediaitem__actions">
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label="Add to timeline"
                      onClick={(e) => {
                        e.stopPropagation();
                        onAddMediaClip?.(asset.id);
                      }}
                    >
                      +
                    </Button>
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="panelnote">
        Media is referenced in place on desktop. Nothing is uploaded or sent anywhere.
      </p>
    </div>
  );
}
