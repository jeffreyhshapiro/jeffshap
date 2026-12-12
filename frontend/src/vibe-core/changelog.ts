import changelog from './changelog.json';

/**
 * The record of shipped changes. PROTECTED: changelog.json is written only by
 * scripts/vibe/finish.mjs. Pages may read these exports freely.
 */
export interface ChangelogEntry {
  /** YYYY-MM-DD, America/New_York */
  date: string;
  /** One plain-language line per change, written by the agent. */
  changes: string[];
}

export const ENTRIES = (changelog as { entries: ChangelogEntry[] }).entries;
export const TOTAL_CHANGES = ENTRIES.reduce((sum, entry) => sum + entry.changes.length, 0);
export const LATEST_ENTRY: ChangelogEntry | undefined = ENTRIES.at(-1);
