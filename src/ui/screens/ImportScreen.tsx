/**
 * Import screen.
 *
 * Picks real files through the platform bridge, probes them with the media
 * engine (duration, codecs, dimensions, audio presence) and drops them into the
 * project bin. Nothing is copied or uploaded — desktop files are referenced in
 * place. From here you go straight into the editor.
 */
import { useState } from 'react';
import { ScreenChrome } from '@/ui/shell/ScreenChrome';
import { Button, Tag, formatDuration, useToast } from '@/ui/primitives';
import { IconArrowLeft, IconFilm, IconImport, IconAudio, IconImage } from '@/ui/icons';
import { pickAndImportMedia } from '@/ui/media/pickAndImport';
import { useEditorStore } from '@/core/store';
import type { MediaAsset } from '@/core/types';
import './screens.css';
import './importScreen.css';

export interface ImportScreenProps {
  onOpenEditor?: () => void;
  onOpenLibrary?: () => void;
  onOpenSettings?: () => void;
  onCommandPalette?: () => void;
  platformLabel?: string;
}

function kindIcon(kind: MediaAsset['kind']) {
  if (kind === 'audio') return IconAudio;
  if (kind === 'image') return IconImage;
  return IconFilm;
}

export default function ImportScreen({
  onOpenEditor,
  onOpenLibrary,
  onOpenSettings,
  onCommandPalette,
  platformLabel = 'local-first',
}: ImportScreenProps) {
  const { toast } = useToast();
  const project = useEditorStore((s) => s.project);
  const addMedia = useEditorStore((s) => s.addMedia);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ imported: number; failed: Array<{ name: string; message: string }> } | null>(null);

  const run = async () => {
    setBusy(true);
    const res = await pickAndImportMedia();
    setBusy(false);
    if (res.cancelled) return;
    if (res.imported.length > 0) addMedia(res.imported);
    setLast({ imported: res.imported.length, failed: res.failed });
    if (res.imported.length > 0) {
      toast({ message: `${res.imported.length} file${res.imported.length === 1 ? '' : 's'} added to the bin.`, tone: 'success' });
    }
    for (const failure of res.failed) {
      toast({ message: `${failure.name}: ${failure.message}`, tone: 'danger' });
    }
  };

  return (
    <ScreenChrome
      active="library"
      onOpenLibrary={onOpenLibrary}
      onOpenSettings={onOpenSettings}
      onCommandPalette={onCommandPalette}
      platformLabel={platformLabel}
    >
      <div className="impscreen">
        <div className="impscreen__head">
          <div>
            <p className="t-eyebrow">Step one</p>
            <h1 className="impscreen__title">Bring in your footage</h1>
            <p className="impscreen__sub t-meta">
              Video, audio and images. Files stay where they are — nothing is copied, uploaded or sent anywhere.
            </p>
          </div>
          <Button variant="ghost" size="sm" iconLeft={<IconArrowLeft size={14} />} onClick={onOpenLibrary}>
            Library
          </Button>
        </div>

        <section className="impdrop" aria-label="Import files">
          <IconImport size={28} />
          <p className="impdrop__title">Choose files to import</p>
          <p className="impdrop__hint t-mono">mp4 · mov · webm · mkv · wav · mp3 · m4a · png · jpg</p>
          <div className="impdrop__actions">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void run()}>
              {busy ? 'Reading files…' : 'Pick files'}
            </Button>
          </div>
        </section>

        {last ? (
          <p className="t-meta">
            {last.imported} imported{last.failed.length > 0 ? `, ${last.failed.length} failed` : ''}.
          </p>
        ) : null}

        <section className="impbin" aria-label="Project bin">
          <div className="impbin__bar">
            <h2 className="impbin__title">Project bin</h2>
            <span className="t-mono impbin__count">{String(project.media.length).padStart(2, '0')}</span>
          </div>

          {project.media.length === 0 ? (
            <p className="t-meta">Empty. Import something to get started.</p>
          ) : (
            <ul className="implist">
              {project.media.map((asset) => {
                const Glyph = kindIcon(asset.kind);
                return (
                  <li key={asset.id} className="improw">
                    <span className="improw__icon">
                      <Glyph size={15} />
                    </span>
                    <span className="improw__name" title={asset.fileName}>
                      {asset.name}
                    </span>
                    <span className="improw__meta t-mono">
                      {asset.kind} · {asset.duration > 0 ? formatDuration(asset.duration) : 'still'}
                      {asset.width ? ` · ${asset.width}×${asset.height}` : ''}
                      {asset.hasAudio ? ' · audio' : ''}
                    </span>
                    <Tag tone="outline">{asset.kind}</Tag>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="impbin__foot">
            <Button
              variant="primary"
              size="sm"
              disabled={project.media.length === 0}
              onClick={onOpenEditor}
            >
              Open in editor
            </Button>
          </div>
        </section>
      </div>
    </ScreenChrome>
  );
}
