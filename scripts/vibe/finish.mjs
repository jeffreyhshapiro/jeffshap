// Ships a /vibe-code-my-site run: records the changes, checks everything,
// then commits, tags, pushes to master and deploys.
//
//   node scripts/vibe/finish.mjs --change "One line about change 1" [--change "..."] [--no-deploy] [--no-push]
//
// One --change per brief that was actually built, written in your own
// words: a short, plain sentence about what changed. These lines are public
// (the change counts come from them), so no quotes from anyone, no names,
// no links.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import {
  CHANGELOG,
  DAILY_LIMIT,
  RUN_FILE,
  fail,
  git,
  readJson,
  readRunState,
  run,
} from './lib.mjs';
import { guard } from './guard.mjs';

const args = process.argv.slice(2);
const changes = args.flatMap((arg, i) => (arg === '--change' ? [args[i + 1]?.trim()] : []));
const noPush = args.includes('--no-push');
const noDeploy = noPush || args.includes('--no-deploy');

const state = readRunState();

// ─── Validate the change lines ─────────────────────────────────
if (changes.length < 1 || changes.length > Math.min(DAILY_LIMIT, state.briefs.length)) {
  fail(`Pass 1 to ${Math.min(DAILY_LIMIT, state.briefs.length)} --change lines, one per brief you built.`);
}
for (const line of changes) {
  if (!line || line.length > 140) fail(`Each --change must be 1 to 140 characters: "${line}"`);
  if (/https?:|www\.|[<>{}`@]/.test(line)) fail(`No links, markup or handles in --change: "${line}"`);
}

// ─── Record ────────────────────────────────────────────────────
const changelogBefore = readFileSync(CHANGELOG, 'utf8');
const changelog = readJson(CHANGELOG);
changelog.entries.push({ date: state.date, changes });
writeFileSync(CHANGELOG, `${JSON.stringify(changelog, null, 2)}\n`);
const day = changelog.entries.length;

const restoreChangelog = () => writeFileSync(CHANGELOG, changelogBefore);
// run() and fail() exit the process; until the commit lands, any exit undoes
// the changelog entry so a retry starts from the same place.
let committed = false;
process.on('exit', (code) => {
  if (code !== 0 && !committed) restoreChangelog();
});

// ─── Check ─────────────────────────────────────────────────────
const { problems } = guard(state.base);
if (problems.length) {
  console.error('\n✗ guard failed:');
  for (const problem of problems) console.error(`  - ${problem}`);
  fail('Fix the problems above (or drop the change that causes them) and run finish again.');
}
console.log('✓ guard passed');

run('npm', ['install', '--no-audit', '--no-fund']);
run('npm', ['run', 'lint', '--workspace=frontend']);
run('npm', ['run', 'build']);
run('node', ['scripts/vibe/smoke.mjs']);

// ─── Ship ──────────────────────────────────────────────────────
const tag = `vibe-day-${day}`;
git('add', '-A');
// Re-run the guard against exactly what is staged, in case install or the
// build touched something.
const recheck = guard(state.base);
if (recheck.problems.length) {
  git('reset', '-q');
  fail(`guard failed after the build:\n  - ${recheck.problems.join('\n  - ')}`);
}

const message = [`vibe: day ${day}`, '', ...changes.map((c) => `- ${c}`)].join('\n');
run('git', ['commit', '-q', '-m', message]);
committed = true;
run('git', ['tag', tag]);

if (noPush) {
  console.log(`\n✓ Committed and tagged ${tag}. Not pushed or deployed (--no-push).`);
  process.exit(0);
}

run('git', ['push', 'origin', 'HEAD:master']);
run('git', ['push', 'origin', tag]);

if (noDeploy) {
  console.log(`\n✓ Pushed ${tag}. Not deployed (--no-deploy).`);
} else {
  run('npx', ['wrangler', 'pages', 'deploy', '--branch', 'master', '--commit-dirty=true']);
  console.log(`\n✓ Day ${day} is live: https://shapiro.tech/vibe-code-my-site/`);
}
rmSync(RUN_FILE);
