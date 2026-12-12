import { LATEST_ENTRY, TOTAL_CHANGES } from './changelog';

/**
 * Change counts, read from changelog.json at build time. PROTECTED: the daily
 * agent may restyle it through the class names below and place it anywhere,
 * but must not edit this file.
 *
 * Class hooks: .vibe-stats, __item, __value, __label.
 */

function formatDate(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
}

export function VibeStats({ className }: { className?: string }) {
  return (
    <dl className={`vibe-stats${className ? ` ${className}` : ''}`} data-vibe="stats">
      <div className="vibe-stats__item">
        <dt className="vibe-stats__label">Changes so far</dt>
        <dd className="vibe-stats__value">{TOTAL_CHANGES}</dd>
      </div>
      <div className="vibe-stats__item">
        <dt className="vibe-stats__label">
          {LATEST_ENTRY ? `Latest update, ${formatDate(LATEST_ENTRY.date)}` : 'Latest update'}
        </dt>
        <dd className="vibe-stats__value">
          {LATEST_ENTRY ? `+${LATEST_ENTRY.changes.length}` : 'Day one'}
        </dd>
      </div>
    </dl>
  );
}
