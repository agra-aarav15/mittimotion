/**
 * Shared 64 px Studio Editing Bay header for full-page studio screens
 * (Reference Remix, Captions, etc.). Uses the Stitch dual-wing M logo,
 * Instrument Serif wordmark, terracotta active underline, and primary CTA.
 */
import { BrandMark } from '@/ui/brand/BrandMark';
import './bayHeader.css';

export type BayHeaderSection = 'intro' | 'home' | 'editor' | 'motion' | 'captions' | 'history';

export interface BayHeaderProps {
  active: BayHeaderSection;
  onRender?: () => void;
  renderLabel?: string;
}

const NAV_ITEMS: ReadonlyArray<{ id: BayHeaderSection; label: string; href: string }> = [
  { id: 'intro', label: 'Director', href: '#/intro' },
  { id: 'home', label: 'Projects', href: '#/home' },
  { id: 'editor', label: 'Editor', href: '#/editor' },
  { id: 'motion', label: 'Reference remix', href: '#/motion' },
  { id: 'captions', label: 'Captions', href: '#/captions' },
  { id: 'history', label: 'History', href: '#/history' },
];

export function BayHeader({ active, onRender, renderLabel = 'Render' }: BayHeaderProps) {
  return (
    <header className="bayhdr">
      <div className="bayhdr__left">
        <a className="bayhdr__brand" href="#/intro">
          <BrandMark size={28} />
          <span>MittiMotion</span>
        </a>
        <nav className="bayhdr__nav" aria-label="Studio sections">
          {NAV_ITEMS.map((item) => (
            <a
              key={item.id}
              href={item.href}
              className={`bayhdr__link${active === item.id ? ' is-active' : ''}`.trim()}
              aria-current={active === item.id ? 'page' : undefined}
            >
              {item.label}
            </a>
          ))}
        </nav>
      </div>
      <div className="bayhdr__right">
        {onRender ? (
          <button type="button" className="bayhdr__cta studio-press" onClick={onRender}>
            {renderLabel}
          </button>
        ) : (
          <a href="#/export" className="bayhdr__cta studio-press">
            {renderLabel}
          </a>
        )}
      </div>
    </header>
  );
}
