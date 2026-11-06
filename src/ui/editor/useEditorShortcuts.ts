/**
 * Editor keyboard shortcuts.
 *
 * Transport and editing keys are bound at the window level while the editor is
 * mounted, and skipped when focus is in a text field so typing never triggers
 * an edit. Every binding calls the real store action — nothing here is a demo.
 */
import { useEffect } from 'react';
import { useEditorStore } from '@/core/store';

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export interface EditorShortcutOptions {
  /** open the command palette */
  onCommandPalette?: () => void;
  /** persist the project */
  onSave?: () => void;
  /** jump back to the library */
  onEscape?: () => void;
}

export function useEditorShortcuts(options: EditorShortcutOptions = {}): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const state = useEditorStore.getState();
      const mod = event.ctrlKey || event.metaKey;

      // Undo / redo
      if (mod && !event.shiftKey && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        state.undo();
        return;
      }
      if (mod && (event.key.toLowerCase() === 'y' || (event.shiftKey && event.key.toLowerCase() === 'z'))) {
        event.preventDefault();
        state.redo();
        return;
      }

      // Save
      if (mod && event.key.toLowerCase() === 's') {
        event.preventDefault();
        options.onSave?.();
        return;
      }

      // Command palette
      if (mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        options.onCommandPalette?.();
        return;
      }

      // Never hijack keys while typing.
      if (isTypingTarget(event.target)) return;

      // Play / pause
      if (event.code === 'Space') {
        event.preventDefault();
        state.togglePlay();
        return;
      }

      // Frame stepping
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        state.stepFrame(event.shiftKey ? -10 : -1);
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        state.stepFrame(event.shiftKey ? 10 : 1);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        state.seek(0);
        return;
      }

      // Delete selection
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (state.selection.clipIds.length === 0) return;
        event.preventDefault();
        state.deleteSelection();
        return;
      }

      // Split at playhead
      if (event.key.toLowerCase() === 's' && !mod) {
        const id = state.selection.clipIds[0];
        if (!id) return;
        event.preventDefault();
        state.splitClip(id, state.playback.time);
        return;
      }

      if (event.key === 'Escape') options.onEscape?.();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [options.onCommandPalette, options.onSave, options.onEscape]);
}
