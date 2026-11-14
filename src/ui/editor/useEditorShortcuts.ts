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
  /**
   * When the host shell already owns the global Ctrl/Cmd+K binding, the editor
   * must not also handle it — two listeners would toggle the palette twice.
   */
  suppressCommandPalette?: boolean;
  /** persist the project */
  onSave?: () => void;
  /** jump back to the library */
  onEscape?: () => void;
  /** toggle the AI Director workspace (Ctrl/Cmd+J) */
  onToggleAiDirector?: () => void;
  /** fit the timeline zoom to the project duration (Shift+Z) */
  onFitTimeline?: () => void;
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

      // Command palette — skipped entirely when the shell owns the binding.
      if (!options.suppressCommandPalette && mod && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        options.onCommandPalette?.();
        return;
      }

      // Never hijack keys while typing.
      if (isTypingTarget(event.target)) return;

      const key = event.key.toLowerCase();

      // Split at playhead — works with or without a selected clip.
      if ((!mod && key === 's') || (mod && key === 'b')) {
        event.preventDefault();
        state.splitAtPlayhead();
        return;
      }

      // Ripple delete: pull every later clip on the same track left.
      if (event.shiftKey && (event.key === 'Delete' || event.key === 'Backspace')) {
        event.preventDefault();
        state.rippleDeleteSelection();
        return;
      }

      // Duplicate the first selected clip.
      if (mod && key === 'd') {
        const id = state.selection.clipIds[0];
        if (!id) return;
        event.preventDefault();
        state.duplicateClip(id);
        return;
      }

      // AI Director workspace.
      if (mod && key === 'j') {
        event.preventDefault();
        options.onToggleAiDirector?.();
        return;
      }

      // Fit the timeline to the project duration.
      if (!mod && event.shiftKey && key === 'z') {
        event.preventDefault();
        options.onFitTimeline?.();
        return;
      }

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

      // NLE transport: K pause, L play, J step back / rewind.
      if (!mod && !event.shiftKey) {
        if (key === 'k') {
          event.preventDefault();
          state.pause();
          return;
        }
        if (key === 'l') {
          event.preventDefault();
          state.play();
          return;
        }
        if (key === 'j') {
          event.preventDefault();
          state.stepFrame(-5);
          return;
        }
      }

      if (event.key === 'Escape') options.onEscape?.();
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    options.onCommandPalette,
    options.suppressCommandPalette,
    options.onSave,
    options.onEscape,
    options.onToggleAiDirector,
    options.onFitTimeline,
  ]);
}
