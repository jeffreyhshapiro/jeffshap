import { VibeForm } from '../vibe-core/VibeForm';
import { VibeStats } from '../vibe-core/VibeStats';
import { Resume } from './Resume';

/**
 * /vibe-code-my-site: the portfolio as visitors reshape it, one daily change
 * at a time. Everything under src/vibe/ is fair game for the daily agent;
 * see VIBE.md for the rules.
 */
export function VibeApp() {
  return (
    <>
      <p className="vibe-strip">
        Visitors are redesigning this page, one day at a time.{' '}
        <a className="link" href="#vibe-panel-title">
          Suggest a change
        </a>
      </p>
      <Resume />
      <aside className="vibe-panel" aria-labelledby="vibe-panel-title">
        <div className="vibe-panel__inner">
          <h2 className="vibe-panel__title" id="vibe-panel-title">
            Vibe code my site
          </h2>
          <p className="vibe-panel__intro">
            This copy of my portfolio changes every day, based on what people ask for here. The{' '}
            <a className="link" href="/">
              original
            </a>{' '}
            stays as it is.
          </p>
          <VibeStats />
          <VibeForm />
        </div>
      </aside>
    </>
  );
}
