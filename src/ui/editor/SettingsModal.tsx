/**
 * In-editor AI settings sheet.
 *
 * Renders the shared <SettingsPanel> over the workspace: 1-click free models,
 * every real provider path (curated presets, custom OpenAI-compatible endpoints,
 * local Ollama/LM Studio, and the desktop CLI provider form) plus editor
 * preferences. `onSaved` fires on every save AND when the sheet closes, so
 * AiDirectorPanel can re-read AI readiness immediately with no page reload.
 */
import { useCallback } from 'react';
import { Button, Dialog } from '@/ui/primitives';
import { SettingsPanel } from '@/ui/screens/SettingsScreen';
import './SettingsModal.css';

/** Frozen contract: imported verbatim by EditorScreen. */
export interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  /** Called after a save and on close so AI readiness can refresh in place. */
  onSaved?: () => void;
}

export function SettingsModal({ open, onClose, onSaved }: SettingsModalProps) {
  const handleClose = useCallback(() => {
    onSaved?.();
    onClose();
  }, [onClose, onSaved]);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      kicker="Configuration"
      title="AI providers"
      description="Any provider, any key. Keys live in the OS keychain — never in your project, never logged."
      width={780}
      className="settings-modal"
      footer={
        <Button variant="ghost" size="sm" onClick={handleClose}>
          Close
        </Button>
      }
    >
      <SettingsPanel layout="dialog" onChanged={() => onSaved?.()} />
    </Dialog>
  );
}

export default SettingsModal;