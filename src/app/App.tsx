/**
 * M0 scaffold shell. This file is a placeholder: ui-design replaces it with the
 * real Home -> Import -> Editor flow (see docs/BUILD.md, milestone M1).
 */
export default function App() {
  return (
    <div
      style={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        padding: 'var(--space-8)',
        gap: 'var(--space-6)',
      }}
    >
      <header style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--space-3)' }}>
        <strong style={{ fontSize: 22, letterSpacing: '-0.02em' }}>MittiMotion</strong>
        <span className="mono" style={{ color: 'var(--fg-muted)', fontSize: 12 }}>
          v2 · M0 scaffold
        </span>
      </header>

      <main style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)', maxWidth: 640 }}>
        <h1 style={{ fontSize: 44, lineHeight: 1.02, letterSpacing: '-0.035em', fontWeight: 500 }}>
          Everything here is being rebuilt.
        </h1>
        <p style={{ color: 'var(--fg-dim)', fontSize: 16 }}>
          The v0.1 browser editor is archived on tag <span className="mono">v0.1.0</span>. This scaffold
          is the foundation for the local-first Windows / Linux / Android editor: design system, timeline
          core, media engine, provider-agnostic AI layer and motion graphics.
        </p>
        <ul style={{ color: 'var(--fg-muted)', paddingLeft: 18, display: 'grid', gap: 6 }}>
          <li>M1 - design gate: Home + Editor screens</li>
          <li>M2 - editor core and preview</li>
          <li>M3 - audio, export, Windows installer</li>
          <li>M4 - providers, any-key AI, agent</li>
        </ul>
      </main>

      <footer className="mono" style={{ marginTop: 'auto', color: 'var(--fg-muted)', fontSize: 11 }}>
        {window.mitti ? `desktop · ${window.mitti.platform} · v${window.mitti.version}` : 'web preview'}
      </footer>
    </div>
  );
}
