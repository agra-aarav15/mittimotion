/**
 * Version history sheet.
 *
 * A real read of the store's undo stack: every entry is one applied edit, with
 * its label, time and kind tag (AI / RMX / MAN). The current row is outlined in
 * terracotta; Restore jumps the project back (or forward) to that snapshot
 * through `store.restoreTo`, which keeps the stack intact.
 */
import { useMemo } from 'react';
import { Button, Dialog, Tag } from '@/ui/primitives';
import { useEditorStore } from '@/core/store';
import './versionHistory.css';

export interface VersionHistoryModalProps {
  open: boolean;
  onClose: () => void;
}

type StepKind = 'AI' | 'RMX' | 'MAN';

function kindOf(label: string): StepKind {
  const lower = label.toLowerCase();
  if (/remix|motion|reel|motif/.test(lower)) return 'RMX';
  if (/ai|direct|generate|auto-?edit|autocut|plan|sentence|caption/.test(lower)) return 'AI';
  return 'MAN';
}

function clockTime(at: number): string {
  try {
    return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '—';
  }
}

export function VersionHistoryModal({ open, onClose }: VersionHistoryModalProps) {
  const history = useEditorStore((s) => s.history);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const restoreTo = useEditorStore((s) => s.restoreTo);

  // Newest first, each row keeps its real stack index.
  const rows = useMemo(
    () =>
      history.entries
        .map((entry, index) => ({ entry, index }))
        .reverse(),
    [history.entries],
  );

  const currentLabel =
    history.index >= 0 ? history.entries[history.index]?.label ?? 'Current version' : 'Start of this session';
  const canUndo = history.index >= 0;
  const canRedo = history.index < history.entries.length - 1;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      kicker="Timeline · Undo stack"
      title="Version history"
      description="Every applied edit, newest first. Restore returns the project to that snapshot and keeps the rest of the stack."
      width={720}
      className="verhist"
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={!canUndo} onClick={() => undo()}>
            Undo last edit
          </Button>
          <Button variant="ghost" size="sm" disabled={!canRedo} onClick={() => redo()}>
            Redo
          </Button>
          <span className="u-spacer" />
          <Button variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <section className="verhist__review" aria-label="Current state">
        <div className="verhist__reviewtext">
          <p className="verhist__reviewkicker">Current version</p>
          <p className="verhist__reviewtitle">{currentLabel}</p>
          <p className="verhist__reviewmeta t-mono">
            {history.entries.length} {history.entries.length === 1 ? 'edit' : 'edits'} this session · step {history.index + 1} of{' '}
            {history.entries.length}
          </p>
        </div>
        <div className="verhist__reviewactions">
          <Button variant="secondary" size="sm" disabled={!canUndo} onClick={() => undo()}>
            Undo
          </Button>
          <Button variant="primary" size="sm" disabled={!canRedo} onClick={() => redo()}>
            Accept
          </Button>
        </div>
      </section>

      {rows.length === 0 ? (
        <p className="verhist__empty">No edits yet. Cut, trim or direct something and the step appears here.</p>
      ) : (
        <ol className="verhist__list">
          {rows.map(({ entry, index }) => {
            const kind = kindOf(entry.label);
            const current = index === history.index;
            const undone = index > history.index;
            return (
              <li
                key={entry.id}
                className={`verhist__row${current ? ' is-current' : ''}${undone ? ' is-undone' : ''}`.trim()}
              >
                <span className={`verhist__tag verhist__tag--${kind.toLowerCase()}`}>{kind}</span>
                <span className="verhist__body">
                  <span className="verhist__label">{entry.label}</span>
                  <span className="verhist__meta t-mono">
                    step {index + 1} · {clockTime(entry.at)}
                    {current ? ' · current' : undone ? ' · undone' : ''}
                  </span>
                </span>
                {current ? (
                  <Tag tone="accent">Current</Tag>
                ) : (
                  <Button variant="secondary" size="sm" onClick={() => restoreTo(index)}>
                    Restore
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Dialog>
  );
}

export default VersionHistoryModal;
