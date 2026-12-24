/**
 * Studio intro (#/intro) — the bay's front door.
 *
 * A calm opening: the serif promise, one composer line ("Create cut" hands the
 * sentence to the AI Director on a fresh 9:16 project), and a bay preview card
 * that shows the four real stages of the workflow. Nothing here fakes a cut.
 */
import { useState } from 'react';
import { IconFilm, IconWand } from '@/ui/icons';
import { BrandMark } from '@/ui/brand/BrandMark';
import type { StartProjectOptions } from './HomeScreen';
import './introScreen.css';

export interface IntroScreenProps {
  onStartProject?: (options: StartProjectOptions) => void;
}

const STEPS: Array<{ n: string; title: string; body: string }> = [
  { n: '01', title: 'Import media', body: 'Drop footage on the bay. Files stay on this machine.' },
  { n: '02', title: 'Direct with words', body: 'One sentence sets the cut, the order and the length.' },
  { n: '03', title: 'Refine by hand', body: 'Captions, timing, grade and every frame are editable.' },
  { n: '04', title: 'Render', body: 'Render a vertical or landscape MP4 from the timeline.' },
];

export default function IntroScreen({ onStartProject }: IntroScreenProps) {
  const [prompt, setPrompt] = useState('');

  const createCut = () => {
    const brief = prompt.trim();
    onStartProject?.({
      aspectId: 'vertical',
      prompt: brief,
      openAiDirector: brief.length > 0,
    });
  };

  return (
    <div className="intro">
      <header className="intro__head">
        <a className="intro__brand" href="#/intro">
          <BrandMark size={28} />
          <span>MittiMotion</span>
        </a>
        <nav className="intro__nav" aria-label="Sections">
          <a href="#/intro" className="intro__link is-active" aria-current="page">
            Director
          </a>
          <a href="#/home" className="intro__link">
            Projects
          </a>
          <a href="#/editor" className="intro__link">
            Editor
          </a>
          <a href="#/motion" className="intro__link">
            Reference remix
          </a>
          <a href="#/captions" className="intro__link">
            Captions
          </a>
          <a href="#/history" className="intro__link">
            History
          </a>
        </nav>
        <a href="#/home" className="intro__open studio-press">
          Open studio
        </a>
      </header>

      <main className="intro__main">
        <div className="intro__hero intro__hero--photo">
          <img
            className="intro__photo"
            src="/photos/bay.jpg"
            alt="A studio bay set up for a shoot"
            width={1400}
            height={933}
            decoding="async"
          />
          <div className="intro__herobody">
            <span className="intro__mark intro__mark--sm" aria-hidden="true">
              <BrandMark size={40} />
            </span>
            <p className="intro__chip">MittiMotion · Studio bay</p>
            <h1 className="intro__title">
              Direct cinema with words.
              <br />
              <em>Edit every frame by hand.</em>
            </h1>
            <p className="intro__lede">
              One sentence starts the cut. The bay plans it, writes captions and keeps every edit undoable — on your machine.
            </p>
            <ul className="intro__vals">
              <li>
                <b>4</b> aspect ratios
              </li>
              <li>
                <b>30</b> fps timeline
              </li>
              <li>
                <b>0</b> uploads
              </li>
            </ul>

            <div className="intro__composer">
            <span className="intro__caret" aria-hidden="true">
              &gt;
            </span>
            <textarea
              id="intro-prompt"
              className="intro__input"
              rows={2}
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                  event.preventDefault();
                  createCut();
                }
              }}
              placeholder="Describe the cut — e.g. a 20 second hype cut from these clips"
              aria-label="Describe the cut"
            />
            <div className="intro__composerbar">
              <span className="intro__hint">Ctrl/Cmd + Enter</span>
              <button type="button" className="intro__cta studio-press" onClick={createCut}>
                <IconWand size={15} />
                Create cut
              </button>
            </div>
          </div>
          <p className="intro__alt">
            No brief yet?{' '}
            <a href="#/home" className="intro__altlink">
              Open projects
            </a>{' '}
            and import footage first.
          </p>
          </div>
        </div>

        <section className="intro__bay" aria-label="Inside the bay">
          <div className="intro__bayhead">
            <span className="intro__baytitle">Studio bay · How a cut is made</span>
            <span className="intro__baymeta t-mono">16:9 · 9:16 · local</span>
          </div>
          <div className="intro__baybody">
            <div className="intro__frame">
              <div className="intro__framebar">
                <span className="intro__dot" aria-hidden="true" />
                <span className="t-mono">PROGRAM</span>
                <span className="intro__frametime t-mono">00:00:00:00</span>
              </div>
              <div className="intro__framecanvas">
                <p className="intro__framequote">Every cut starts with a sentence.</p>
                <p className="intro__framesub">Write one above. The Director builds the first timeline.</p>
              </div>
              <div className="intro__strip" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
            </div>
            <ol className="intro__steps">
              {STEPS.map((step) => (
                <li key={step.n} className="intro__step">
                  <span className="intro__stepnum t-mono">{step.n}</span>
                  <span className="intro__stepbody">
                    <span className="intro__steptitle">{step.title}</span>
                    <span className="intro__stepcopy">{step.body}</span>
                  </span>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <footer className="intro__foot">
          <IconFilm size={13} />
          <span>Local-first editing bay · projects are plain JSON on this machine.</span>
        </footer>
      </main>
    </div>
  );
}
