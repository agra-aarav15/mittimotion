import { useMemo, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import {
  Button,
  FrameStill,
  TextInput,
  formatDuration,
  useToast,
} from '@/ui/primitives';
import {
  IconArrowUpRight,
  IconAudio,
  IconFilm,
  IconImage,
  IconImport,
  IconSearch,
} from '@/ui/icons';
import type { IconProps } from '@/ui/icons';
import type { UiAsset } from '@/ui/mock';
import { useEditorStore } from '@/core/store';
import { platform } from '@/platform';
import type { ResolvedUrlMedia } from '@/media/urlImport';
import {
  parseDownloadedFilepath,
  parseResolveJson,
  planUrlDownload,
  planUrlResolve,
} from '@/media/urlImport';
import { importOneFile } from '@/media/import';
import { importRawFiles, pickAndImportMedia } from '@/ui/media/pickAndImport';
import './MediaPanel.css';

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

const DOWNLOAD_MIME_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  m4a: 'audio/mp4',
  mp3: 'audio/mpeg',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
};

function mimeForDownloadName(name: string): string {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  return DOWNLOAD_MIME_BY_EXT[ext] ?? 'application/octet-stream';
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
  const mediaTools = platform.mediaTools;
  const canImportFromUrl = Boolean(mediaTools?.canUseMediaTools);
  const [urlOpen, setUrlOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [urlResolving, setUrlResolving] = useState(false);
  const [urlDownloading, setUrlDownloading] = useState(false);
  const [resolvedUrl, setResolvedUrl] = useState<ResolvedUrlMedia | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  /** Ids imported through this panel: a second download of the same video is refused. */
  const importedUrlIds = useRef<Set<string>>(new Set());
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

  function toggleUrlImport() {
    if (urlOpen) {
      setUrlOpen(false);
      setResolvedUrl(null);
      setUrlError(null);
      return;
    }
    setUrlOpen(true);
  }

  async function handleResolveUrl() {
    if (!mediaTools?.canUseMediaTools || urlResolving) return;
    setUrlResolving(true);
    setUrlError(null);
    setResolvedUrl(null);
    try {
      const plan = planUrlResolve({ url: urlInput });
      const result = await mediaTools.run({
        tool: 'yt-dlp',
        args: plan.args,
        expectedOutput: plan.expectedOutput,
        timeoutMs: 120_000,
      });
      if (!result.ok) {
        setUrlError(result.stderr.trim() || 'yt-dlp could not resolve that link.');
        return;
      }
      const resolved = parseResolveJson(result.stdout, urlInput);
      if (importedUrlIds.current.has(resolved.id)) {
        setUrlError(`${resolved.title} is already imported in this session.`);
        return;
      }
      setResolvedUrl(resolved);
    } catch (error) {
      setUrlError(error instanceof Error ? error.message : String(error));
    } finally {
      setUrlResolving(false);
    }
  }

  async function handleDownloadUrl() {
    if (!mediaTools?.canUseMediaTools || !resolvedUrl || urlDownloading) return;
    setUrlDownloading(true);
    setUrlError(null);
    try {
      // `status` resolves the binary without running the full encoder probe, so
      // the download starts immediately; only the FFmpeg path is needed here.
      const capability = await mediaTools.status();
      if (!capability.ffmpeg.path) {
        setUrlError(capability.hint || 'FFmpeg was not found. URL import needs it for the merge.');
        return;
      }
      const storageRoot = platform.autosaveDir;
      if (!storageRoot) {
        setUrlError('No app storage directory is available for the download.');
        return;
      }
      const plan = planUrlDownload({
        media: resolvedUrl,
        ffmpegPath: capability.ffmpeg.path,
        destinationDir: `${storageRoot}/url-import`,
        existingIds: importedUrlIds.current,
      });
      const result = await mediaTools.run({
        tool: 'yt-dlp',
        args: plan.args,
        expectedOutput: plan.expectedOutput,
        // Downloads can take a while; the bridge still caps this at four hours.
        timeoutMs: 30 * 60_000,
      });
      if (!result.ok) {
        setUrlError(result.stderr.trim() || 'The download did not finish.');
        return;
      }
      const filePath = parseDownloadedFilepath(result.stdout);
      if (!filePath) {
        setUrlError('yt-dlp finished but did not report a file path.');
        return;
      }
      const fileName = filePath.split(/[\\/]/).pop() || 'url-import';
      const asset = await importOneFile({
        name: fileName,
        size: 0,
        mime: mimeForDownloadName(fileName),
        path: filePath,
      });
      addMedia([asset]);
      importedUrlIds.current.add(resolvedUrl.id);
      toast({ message: `Imported ${asset.name}.`, tone: 'success' });
      setResolvedUrl(null);
      setUrlInput('');
      setUrlOpen(false);
    } catch (error) {
      setUrlError(error instanceof Error ? error.message : String(error));
    } finally {
      setUrlDownloading(false);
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

      {canImportFromUrl ? (
        <div className="panelurl">
          <Button
            variant="ghost"
            size="sm"
            block
            iconLeft={<IconArrowUpRight size={14} />}
            onClick={toggleUrlImport}
          >
            {urlOpen ? 'Close URL import' : 'Import from URL'}
          </Button>

          {urlOpen ? (
            <div className="panelurl__form">
              <div className="panelurl__row">
                <TextInput
                  mono
                  type="url"
                  placeholder="https://..."
                  aria-label="Video URL"
                  spellCheck={false}
                  autoComplete="off"
                  value={urlInput}
                  disabled={urlResolving || urlDownloading}
                  onChange={(event) => setUrlInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void handleResolveUrl();
                  }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={urlResolving || urlDownloading || urlInput.trim().length === 0}
                  onClick={() => void handleResolveUrl()}
                >
                  {urlResolving ? 'Resolving...' : 'Resolve'}
                </Button>
              </div>

              {urlError ? <p className="panelurl__error">{urlError}</p> : null}

              {resolvedUrl ? (
                <div className="panelurl__result">
                  <div className="panelurl__card">
                    {resolvedUrl.thumbnailUrl ? (
                      <img
                        className="panelurl__thumb"
                        src={resolvedUrl.thumbnailUrl}
                        alt=""
                        loading="lazy"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <span className="panelurl__thumb panelurl__thumb--empty" aria-hidden="true" />
                    )}
                    <span className="panelurl__info">
                      <span className="panelurl__title" title={resolvedUrl.title}>
                        {resolvedUrl.title}
                      </span>
                      <span className="panelurl__meta t-mono">
                        {[
                          resolvedUrl.uploader,
                          resolvedUrl.durationSec ? formatDuration(resolvedUrl.durationSec) : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'duration unknown'}
                      </span>
                    </span>
                  </div>
                  <div className="panelurl__actions">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={urlDownloading}
                      onClick={() => void handleDownloadUrl()}
                    >
                      {urlDownloading ? 'Downloading...' : 'Download and import'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={urlDownloading}
                      onClick={() => {
                        setResolvedUrl(null);
                        setUrlError(null);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                  <p className="panelurl__note">
                    Downloads into app storage, then imports into the bin. The file stays local.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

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
