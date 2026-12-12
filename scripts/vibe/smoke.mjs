// Loads the built site in headless Chrome and checks /vibe-code-my-site:
// no uncaught errors, no requests to unexpected hosts, the form and counts
// render, and every word of the portfolio's content is still on the page.
// Saves desktop and mobile screenshots to .vibe/ for the agent to look at.
//
//   node scripts/vibe/smoke.mjs        (after `npm run build`)
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { ROOT, STATE_DIR, fail } from './lib.mjs';

const PORT = 4317;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ROUTE = '/vibe-code-my-site/';
const ALLOWED_HOSTS = new Set([
  '127.0.0.1',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'challenges.cloudflare.com',
]);

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const found = candidates.find((path) => path && existsSync(path));
  if (!found) fail('No Chrome found. Set CHROME_PATH.');
  return found;
}

/** Every string of portfolio content that must appear on the page. */
async function expectedContent() {
  const data = join(ROOT, 'frontend/src/data');
  const { EXPERIENCE, PROJECTS, EDUCATION } = await import(join(data, 'resume.ts'));
  const { HEADLINE, SITE } = await import(join(data, 'seo.ts'));
  const { LINKS } = await import(join(data, 'links.ts'));
  return [
    SITE.name,
    HEADLINE,
    ...LINKS.map((link) => link.label),
    ...EXPERIENCE.flatMap((p) => [
      p.company,
      p.location,
      ...p.roles.flatMap((r) => [r.title, r.dates]),
      ...(p.bullets ?? []),
    ]),
    ...PROJECTS.flatMap((p) => [p.name, p.label, p.description]),
    ...EDUCATION.flatMap((e) => [e.credential, e.school, e.location, e.dates]),
  ].filter(Boolean);
}

const normalize = (text) => text.replace(/\s+/g, ' ').trim();

async function waitForServer() {
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(ORIGIN)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('preview server did not start');
}

const server = spawn(
  'npx',
  ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
  { cwd: join(ROOT, 'frontend'), stdio: 'ignore', detached: true }
);
const stopServer = () => {
  try {
    process.kill(-server.pid);
  } catch {
    /* already gone */
  }
};

const problems = [];

// Size budget for everything the build ships, lazy chunks included. Enough
// for three.js and a small game; not enough for something sprawling.
const BUDGET_BYTES = 1.5 * 1024 * 1024;
const assetsDir = join(ROOT, 'frontend/dist/assets');
const shipped = readdirSync(assetsDir)
  .filter((file) => /\.(js|css)$/.test(file))
  .reduce((sum, file) => sum + statSync(join(assetsDir, file)).size, 0);
console.log(`bundle: ${(shipped / 1024).toFixed(0)} KB of JS and CSS (budget ${BUDGET_BYTES / 1024} KB)`);
if (shipped > BUDGET_BYTES) {
  problems.push(`the build ships ${(shipped / 1024).toFixed(0)} KB of JS and CSS, over the ${BUDGET_BYTES / 1024} KB budget`);
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({ executablePath: findChrome() });
  mkdirSync(STATE_DIR, { recursive: true });

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 390, height: 844 },
  ]) {
    const page = await browser.newPage({ viewport });
    page.on('pageerror', (error) => problems.push(`${viewport.name}: uncaught error: ${error.message}`));
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol === 'data:' || url.protocol === 'blob:') return;
      if (!ALLOWED_HOSTS.has(url.hostname)) {
        problems.push(`${viewport.name}: request to unexpected host ${url.hostname}`);
      }
    });

    await page.goto(`${ORIGIN}${ROUTE}`, { waitUntil: 'load', timeout: 20_000 });
    // Give effects, canvases and lazy chunks a moment to settle.
    await page.waitForTimeout(2500);

    if (viewport.name === 'desktop') {
      if (!(await page.locator('[data-vibe="form"] textarea').count())) {
        problems.push('the suggestion form (VibeForm) is not on the page');
      }
      if (!(await page.locator('[data-vibe="stats"]').count())) {
        problems.push('the change counts (VibeStats) are not on the page');
      }
      const text = normalize(await page.evaluate(() => document.body.textContent ?? ''));
      for (const expected of await expectedContent()) {
        if (!text.includes(normalize(expected))) {
          problems.push(`content missing from the page: "${expected.slice(0, 70)}"`);
        }
      }
    }

    const shot = join(STATE_DIR, `screenshot-${viewport.name}.local.png`);
    await page.screenshot({ path: shot, fullPage: true });
    console.log(`screenshot: ${shot}`);
    await page.close();
  }

  // The original portfolio must be untouched by all this.
  const page = await browser.newPage();
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
  if (!(await page.locator('h1.masthead__name').count())) {
    problems.push('the original portfolio at / did not render');
  }
} catch (error) {
  problems.push(`smoke test crashed: ${error.message}`);
} finally {
  await browser?.close();
  stopServer();
}

if (problems.length) {
  console.error(`\n✗ smoke test found ${problems.length} problem(s):`);
  for (const problem of [...new Set(problems)]) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log('✓ smoke test passed');
