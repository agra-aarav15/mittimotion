/**
 * In-editor export sheet.
 *
 * A thin, focused wrapper around the shared <ExportPanel> so the real preset
 * selector, resolution / fps / bitrate summary, live render progress, cancel and
 * save flow are reachable without leaving the editor workspace. Closing the sheet
 * aborts an in-flight render (the panel's cleanup owns the AbortController).
 */
import { Button, Dialog } from '@/ui/primitives';
import { ExportPanel } from '@/ui/screens/ExportScreen';
import './ExportModal.css';

/** Frozen contract: imported verbatim by EditorScreen. */
export interface ExportModalProps {
  open: boolean;
  onClose: () => void;
}

export function ExportModal({ open, onClose }: ExportModalProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      kicker="Output"
      title="Export video"
      description="Renders the timeline with the same compositor as the preview, then saves the file through this platform."
      width={760}
      className="export-modal"
      footer={
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      }
    >
      <ExportPanel layout="dialog" />
    </Dialog>
  );
}

export default ExportModal;