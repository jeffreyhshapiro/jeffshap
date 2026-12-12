// Shared helpers for the /vibe-code-my-site daily run. See VIBE.md.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
export const STATE_DIR = join(ROOT, '.vibe');
export const RUN_FILE = join(STATE_DIR, 'run.local.json');
export const CHANGELOG = join(ROOT, 'frontend/src/vibe-core/changelog.json');
export const SAFETY_FILE = join(ROOT, 'vibe/SAFETY.md');

/** Changes built per day, at most. */
export const DAILY_LIMIT = 3;

export function today() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

export function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

/** Run a command, inheriting stdio. Exits the process on failure. */
export function run(cmd, args, options = {}) {
  console.log(`$ ${cmd} ${args.join(' ')}`);
  const result = spawnSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...options });
  if (result.status !== 0) fail(`${cmd} ${args[0] ?? ''} failed (exit ${result.status})`);
}

/** Run a command and return its stdout. Throws on failure. */
export function capture(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
    ...options,
  });
}

export function git(...args) {
  return capture('git', args).trim();
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function readRunState() {
  if (!existsSync(RUN_FILE)) fail('No run in progress. Start one with `npm run vibe:start`.');
  return readJson(RUN_FILE);
}

/** The KV namespace id, read from wrangler.toml so there is one source of truth. */
export function kvNamespaceId() {
  const toml = readFileSync(join(ROOT, 'wrangler.toml'), 'utf8');
  const match = toml.match(/binding\s*=\s*"VIBE_SUBMISSIONS"\s*\nid\s*=\s*"([^"]+)"/);
  if (!match || match[1].startsWith('REPLACE')) {
    fail('wrangler.toml has no VIBE_SUBMISSIONS namespace id yet. See VIBE.md, "Setup".');
  }
  return match[1];
}

export function wrangler(args) {
  return capture('npx', ['wrangler', ...args], { env: { ...process.env, NO_COLOR: '1' } });
}
