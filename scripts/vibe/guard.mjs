// Checks that a vibe run changed only what it is allowed to change, and that
// what it wrote cannot phone home, redirect, inject markup or load outside
// code. Runs against the working tree, compared with the run's base commit.
//
//   node scripts/vibe/guard.mjs [base-sha]
//
// This is the line the agent cannot argue its way past: whatever a brief
// asked for, a change that trips this does not ship.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CHANGELOG, DAILY_LIMIT, ROOT, capture, git, readRunState } from './lib.mjs';

/** Paths the agent may touch. Everything else is off limits. */
const ALLOWED_PREFIXES = [
  'frontend/src/vibe/',
  'frontend/vibe-code-my-site/',
  'frontend/public/vibe/',
];
const CHANGELOG_PATH = 'frontend/src/vibe-core/changelog.json';
const PACKAGE_PATH = 'frontend/package.json';
const LOCK_PATH = 'package-lock.json';

/** npm packages the agent may add. Exact names only. */
export const ALLOWED_PACKAGES = new Set([
  'three',
  '@types/three',
  '@react-three/fiber',
  '@react-three/drei',
  'motion',
  'gsap',
  'matter-js',
  '@types/matter-js',
  'pixi.js',
  'canvas-confetti',
  '@types/canvas-confetti',
]);

/** Hosts a URL in the agent's code may point at. */
const ALLOWED_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com', 'www.w3.org']);

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.css', '.html', '.json', '.svg',
  '.glsl', '.vert', '.frag', '.txt', '.md',
]);
const ASSET_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.glb', '.gltf', '.woff2',
  '.mp3', '.ogg', '.wav',
]);
const MAX_ASSET_BYTES = 1.5 * 1024 * 1024;

/** Patterns no vibe code may contain, with the reason shown on a hit. */
const FORBIDDEN = [
  [/\bfetch\s*\(/, 'network request (fetch)'],
  [/\bXMLHttpRequest\b/, 'network request (XMLHttpRequest)'],
  [/\bWebSocket\b|\bEventSource\b|\bRTCPeerConnection\b/, 'network connection'],
  [/\bsendBeacon\b/, 'beacon'],
  [/\bimport\s*\(\s*['"`]https?:/, 'remote import'],
  [/\beval\s*\(|\bnew\s+Function\b|setTimeout\s*\(\s*['"`]/, 'dynamic code evaluation'],
  [/dangerouslySetInnerHTML|\.innerHTML\b|\.outerHTML\b|insertAdjacentHTML|document\.write/, 'raw HTML injection'],
  [/<\s*(iframe|object|embed|form)\b/i, 'embedded frame or extra form'],
  [/\bwindow\.open\b|\blocation\s*\.\s*(href|assign|replace)\b|\blocation\s*=|\bhistory\.(push|replace)State\b/, 'navigation or redirect'],
  [/\bnavigator\s*\.\s*(geolocation|mediaDevices|clipboard|credentials|serviceWorker|share|usb|bluetooth|hid|serial)\b/, 'sensitive browser API'],
  [/\bNotification\b|\bPushManager\b|\bserviceWorker\b/, 'notifications or service worker'],
  [/\bdocument\.cookie\b|\bindexedDB\b/, 'cookies or IndexedDB'],
  [/\bpostMessage\b/, 'cross-window messaging'],
  [/\/api\//, 'API call (only vibe-core talks to the server)'],
  [/\bon[a-z]+\s*=\s*["']/i, 'inline event handler attribute'],
  [/javascript:/i, 'javascript: URL'],
];

function changedFiles(base) {
  const tracked = git('diff', '--name-only', base).split('\n');
  const untracked = git('ls-files', '--others', '--exclude-standard').split('\n');
  return [...new Set([...tracked, ...untracked])].filter(Boolean).sort();
}

function showAtBase(base, path) {
  try {
    return capture('git', ['show', `${base}:${path}`]);
  } catch {
    return null;
  }
}

function checkPackageJson(base, problems) {
  const before = JSON.parse(showAtBase(base, PACKAGE_PATH));
  const after = JSON.parse(readFileSync(join(ROOT, PACKAGE_PATH), 'utf8'));
  const strip = ({ dependencies: _d, devDependencies: _dd, ...rest }) => JSON.stringify(rest);
  if (strip(before) !== strip(after)) {
    problems.push(`${PACKAGE_PATH}: only dependencies may change, not scripts or config`);
  }
  for (const field of ['dependencies', 'devDependencies']) {
    const old = before[field] ?? {};
    for (const [name, version] of Object.entries(after[field] ?? {})) {
      if (old[name] === version) continue;
      if (!ALLOWED_PACKAGES.has(name)) {
        problems.push(`${PACKAGE_PATH}: ${name} is not on the package allowlist`);
      } else if (!/^[~^]?\d+\.\d+\.\d+(-[\w.]+)?$/.test(version)) {
        problems.push(`${PACKAGE_PATH}: ${name} must use a plain registry version, got "${version}"`);
      }
    }
  }
}

function checkLockfile(problems) {
  const lock = JSON.parse(readFileSync(join(ROOT, LOCK_PATH), 'utf8'));
  for (const [path, meta] of Object.entries(lock.packages ?? {})) {
    if (meta.link) continue; // the workspace's own packages
    if (meta.resolved && !meta.resolved.startsWith('https://registry.npmjs.org/')) {
      problems.push(`${LOCK_PATH}: ${path} resolves outside the npm registry`);
    }
  }
}

function checkChangelog(base, problems) {
  const before = JSON.parse(showAtBase(base, CHANGELOG_PATH) ?? '{"entries":[]}').entries;
  const after = JSON.parse(readFileSync(CHANGELOG, 'utf8')).entries;
  if (!Array.isArray(after) || after.length !== before.length + 1) {
    problems.push(`${CHANGELOG_PATH}: a run appends exactly one entry`);
    return;
  }
  if (JSON.stringify(after.slice(0, -1)) !== JSON.stringify(before)) {
    problems.push(`${CHANGELOG_PATH}: earlier entries must not change`);
  }
  const entry = after.at(-1);
  if (!Array.isArray(entry.changes) || entry.changes.length < 1 || entry.changes.length > DAILY_LIMIT) {
    problems.push(`${CHANGELOG_PATH}: the new entry needs 1 to ${DAILY_LIMIT} changes`);
  }
}

function checkSource(path, problems) {
  const full = join(ROOT, path);
  if (!existsSync(full)) return; // a deletion inside an allowed folder
  const ext = extname(path).toLowerCase();
  const size = statSync(full).size;

  if (ASSET_EXTENSIONS.has(ext)) {
    if (!path.startsWith('frontend/public/vibe/')) {
      problems.push(`${path}: binary assets belong in frontend/public/vibe/`);
    }
    if (size > MAX_ASSET_BYTES) problems.push(`${path}: larger than 1.5 MB`);
    return;
  }
  if (!TEXT_EXTENSIONS.has(ext)) {
    problems.push(`${path}: file type ${ext || '(none)'} is not allowed`);
    return;
  }
  if (size > 400 * 1024) problems.push(`${path}: text file larger than 400 KB`);

  const text = readFileSync(full, 'utf8');
  const isEntryHtml = path === 'frontend/vibe-code-my-site/index.html';
  for (const [pattern, reason] of FORBIDDEN) {
    if (pattern.test(text)) problems.push(`${path}: ${reason} (${pattern})`);
  }
  for (const match of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
    if (!ALLOWED_HOSTS.has(match[1].toLowerCase())) {
      problems.push(`${path}: points at ${match[1]}, which is not an allowed host`);
    }
  }
  if (/<\s*script\b/i.test(text)) {
    const scripts = [...text.matchAll(/<\s*script\b[^>]*>/gi)].map((m) => m[0]);
    const onlyEntry =
      isEntryHtml &&
      scripts.length === 1 &&
      /type="module"\s+src="\/src\/vibe\/main\.tsx"/.test(scripts[0]);
    if (!onlyEntry) problems.push(`${path}: <script> tags are not allowed`);
  }
}

function checkEntryHtml(problems) {
  const html = readFileSync(join(ROOT, 'frontend/vibe-code-my-site/index.html'), 'utf8');
  if (!html.includes('src="/src/vibe/main.tsx"')) {
    problems.push('vibe-code-my-site/index.html must still load /src/vibe/main.tsx');
  }
  if (!/<meta\s+name="robots"\s+content="noindex"/.test(html)) {
    problems.push('vibe-code-my-site/index.html must keep <meta name="robots" content="noindex">');
  }
}

function checkCoreStillUsed(problems) {
  const files = capture('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'frontend/src/vibe'])
    .split('\n')
    .filter(Boolean);
  const all = files.map((f) => (existsSync(join(ROOT, f)) ? readFileSync(join(ROOT, f), 'utf8') : '')).join('\n');
  for (const name of ['VibeForm', 'VibeStats']) {
    if (!new RegExp(`from\\s+['"]\\.\\.?/(\\.\\./)*vibe-core/${name}['"]`).test(all)) {
      problems.push(`src/vibe must still render <${name} /> from vibe-core`);
    }
  }
}

export function guard(base) {
  const problems = [];
  const files = changedFiles(base);

  for (const path of files) {
    if (path === CHANGELOG_PATH) checkChangelog(base, problems);
    else if (path === PACKAGE_PATH) checkPackageJson(base, problems);
    else if (path === LOCK_PATH) checkLockfile(problems);
    else if (ALLOWED_PREFIXES.some((prefix) => path.startsWith(prefix))) checkSource(path, problems);
    else problems.push(`${path}: outside the paths a vibe run may change`);
  }
  if (files.includes(LOCK_PATH) && !files.includes(PACKAGE_PATH)) {
    problems.push(`${LOCK_PATH} changed without ${PACKAGE_PATH}`);
  }
  checkEntryHtml(problems);
  checkCoreStillUsed(problems);

  return { files, problems };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const base = process.argv[2] ?? readRunState().base;
  const { files, problems } = guard(base);
  console.log(`guard: ${files.length} changed file(s) since ${base.slice(0, 8)}`);
  for (const file of files) console.log(`  ${file}`);
  if (problems.length) {
    console.error(`\n✗ guard found ${problems.length} problem(s):`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log('✓ guard passed');
}
