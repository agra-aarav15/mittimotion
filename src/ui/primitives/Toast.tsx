import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { IconClose, IconCheck, IconAlert } from '../icons';
import './primitives.css';

export type ToastTone = 'default' | 'danger' | 'success';

export interface ToastInput {
  message: string;
  tone?: ToastTone;
  /** ms, 0 = stay until dismissed */
  duration?: number;
}

interface ToastItem extends ToastInput {
  id: number;
}

interface ToastContextValue {
  toast: (input: ToastInput | string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

/**
 * Toasts confirm actions that already happened. They never fake progress and
 * they auto-dismiss; the close button keeps them dismissible by keyboard.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  // Toasts stay mounted for one exit beat so `.is-leaving` can play before the
  // row is dropped. The value mirrors --dur-fast in design/motion.css.
  const [leaving, setLeaving] = useState<number[]>([]);
  const pending = useRef<Set<number>>(new Set());

  const dismiss = useCallback((id: number) => {
    if (pending.current.has(id)) return;
    pending.current.add(id);
    setLeaving((list) => [...list, id]);
    window.setTimeout(() => {
      pending.current.delete(id);
      setItems((list) => list.filter((item) => item.id !== id));
      setLeaving((list) => list.filter((entry) => entry !== id));
    }, 160);
  }, []);

  const toast = useCallback(
    (input: ToastInput | string) => {
      const item: ToastItem = {
        id: nextId.current++,
        tone: 'default',
        duration: 4200,
        ...(typeof input === 'string' ? { message: input } : input),
      };
      setItems((list) => [...list.slice(-3), item]);
      if (item.duration && item.duration > 0) {
        window.setTimeout(() => dismiss(item.id), item.duration);
      }
    },
    [dismiss],
  );

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="mm-toasts" role="status" aria-live="polite">
        {items.map((item) => (
          <div
            key={item.id}
            className={`mm-toast mm-toast--${item.tone ?? 'default'} ${leaving.includes(item.id) ? 'is-leaving' : ''}`.trim()}
          >
            <span className="mm-toast__glyph" aria-hidden="true">
              {item.tone === 'danger' ? <IconAlert size={14} /> : item.tone === 'success' ? <IconCheck size={14} /> : null}
            </span>
            <span className="mm-toast__msg">{item.message}</span>
            <button type="button" className="mm-toast__close" aria-label="Dismiss" onClick={() => dismiss(item.id)}>
              <IconClose size={13} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside <ToastProvider>');
  return ctx;
}
