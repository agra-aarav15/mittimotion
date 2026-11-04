import type { CSSProperties, ReactNode } from 'react';
import './shell.css';

/**
 * Shared app chrome for every screen that is not the editor workspace.
 * Wordmark, primary nav, command-palette hint. Hairline bottom, no gradients.
 */
export interface ScreenChromeProps {
  active: 'library' | 'settings' | 'none';
  children: ReactNode;
  onOpenLibrary?: () => void;
  onOpenSettings?: () => void;
  onCommandPalette?: () => void;
  /** honest platform label, e.g. "web preview" or "windows · desktop" */
  platformLabel?: string;
}

export function shortcutHint(): string {
  if (typeof navigator === 'undefined') return 'Ctrl K';
  const isMac = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);
  return isMac ? '⌘K' : 'Ctrl K';
}

export function ScreenChrome({
  active,
  children,
  onOpenLibrary,
  onOpenSettings,
  onCommandPalette,
  platformLabel = 'local-first · web preview',
}: ScreenChromeProps) {
  return (
    <div className="mm-screen">
      <header className="mm-screen__bar">
        <button className="mm-brand" type="button" onClick={onOpenLibrary} aria-label="MittiMotion — library">
          <MittiMarkSmall />
          <span className="mm-brand__word">MittiMotion</span>
          <span className="mm-brand__ver t-mono">v2</span>
        </button>

        <nav className="mm-screennav" aria-label="Primary">
          <button
            type="button"
            className={`mm-screennav__link ${active === 'library' ? 'is-active' : ''}`.trim()}
            aria-current={active === 'library' ? 'page' : undefined}
            onClick={onOpenLibrary}
          >
            Library
          </button>
          <button
            type="button"
            className={`mm-screennav__link ${active === 'settings' ? 'is-active' : ''}`.trim()}
            aria-current={active === 'settings' ? 'page' : undefined}
            onClick={onOpenSettings}
          >
            Settings
          </button>
        </nav>

        <span className="mm-screen__spacer" />

        <span className="mm-screen__platform t-meta">{platformLabel}</span>
        <button
          type="button"
          className="mm-cmdhint"
          onClick={onCommandPalette}
          aria-label={`Open command palette (${shortcutHint()})`}
        >
          <span className="t-mono">Command</span>
          <kbd className="mm-kbd">{shortcutHint()}</kbd>
        </button>
      </header>
      <main className="mm-screen__main">{children}</main>
    </div>
  );
}

function MittiMarkSmall() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 17.6V6.4l5.4 5.2L14.8 6.4v11.2" />
      <path d="M17 4.4h2.6v2.6M17 19.6h2.6v-2.6" strokeWidth="1.2" opacity="0.55" />
    </svg>
  );
}

/** Small mono numbered section label used across editorial screens. */
export function SectionLabel({
  index,
  children,
  right,
  style,
}: {
  index?: string;
  children: ReactNode;
  right?: ReactNode;
  style?: CSSProperties;
}) {
  return (
    <div className="mm-sectionlabel" style={style}>
      <span className="mm-sectionlabel__left">
        {index ? <span className="mm-sectionlabel__index t-num">{index}</span> : null}
        <span className="t-eyebrow">{children}</span>
      </span>
      {right ? <span className="mm-sectionlabel__right">{right}</span> : null}
    </div>
  );
}
