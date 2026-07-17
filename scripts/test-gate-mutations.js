'use strict';

// Gate mutation regression.
//
// The contract checks in scripts/check-local-contracts.js prove that assertions
// are *present* in the test sources. Presence is not execution: a suite can keep
// every pinned literal byte-identical and still gate nothing. This script proves
// the opposite direction by observation -- it plants a real defect, one per test
// runner, and requires `npm test` to reject each one from the runner that owns it.
//
// It runs from the Makefile as a prerequisite of `verify`, deliberately OUTSIDE
// `npm run verify`, so it cannot be disabled by the composition it polices.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const COPIED_ENTRIES = ['package.json', 'preload.js', 'js', 'scripts'];

// Each mutation must be a genuine behavioural defect that leaves every literal
// pinned by scripts/check-local-contracts.js byte-identical, so a rejection can
// only come from the suite actually running.
const MUTATIONS = [
  {
    file: 'js/timer.js',
    before: 'if (!Number.isInteger(value) || value <= 0) {',
    after: 'if (!Number.isInteger(value) || value < 0) {',
    runner: 'scripts/test-timer.js',
    defect: 'a zero-minute duration is accepted'
  },
  {
    file: 'js/notification.js',
    before: "if (NotificationApi.permission !== 'default') {",
    after: "if (NotificationApi.permission === 'default') {",
    runner: 'scripts/test-notification.js',
    defect: 'denied notification permission is re-requested'
  },
  {
    file: 'js/main-process.js',
    before: "if (command !== 'close') {",
    after: "if (command === 'close') {",
    runner: 'scripts/test-main-process.js',
    defect: 'the close IPC command guard is inverted'
  },
  {
    file: 'js/app.js',
    before: 'if (timer !== activeTimerTab.timer) {',
    after: 'if (timer === activeTimerTab.timer) {',
    runner: 'scripts/test-app-wiring.js',
    defect: 'a hidden countdown keeps running across a tab switch'
  },
  {
    file: 'js/electron-app.js',
    before: '&& event.sender === window.webContents',
    after: '&& event.sender !== window.webContents',
    runner: 'scripts/test-electron-app.js',
    defect: 'the privileged IPC sender identity check is inverted'
  },
  {
    file: 'preload.js',
    before: "if (typeof url !== 'string') {",
    after: "if (typeof url === 'string') {",
    runner: 'scripts/test-preload-api.js',
    defect: 'the preload external URL type guard is inverted'
  }
];

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Closed-world coverage, derived from the command the suite actually runs rather
// than from a second hand-maintained list: every runner `npm test` invokes must
// carry exactly one planted defect. An emptied or trimmed table cannot report
// success, and a runner added to `npm test` without a defect fails this check.
const testScript = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts.test;
const invokedRunners = Array.from(
  testScript.matchAll(/node\s+(scripts\/test-[A-Za-z0-9-]+\.js)/g),
  (match) => match[1]
);
assert.ok(invokedRunners.length > 0, 'npm test must invoke at least one regression runner');
assert.deepEqual(
  MUTATIONS.map((mutation) => mutation.runner).sort(),
  [...invokedRunners].sort(),
  'every runner invoked by npm test must have exactly one planted defect proving that it executes and gates'
);

const checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'pomo-gate-mutations-'));
process.on('exit', () => {
  fs.rmSync(checkout, { recursive: true, force: true });
});

// Mutate an isolated copy so the real working tree is never touched.
for (const entry of COPIED_ENTRIES) {
  fs.cpSync(path.join(ROOT, entry), path.join(checkout, entry), { recursive: true });
}

function runSuite() {
  try {
    const output = execFileSync('npm', ['test'], {
      cwd: checkout,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });

    return { code: 0, output };
  } catch (error) {
    return {
      code: error.status === undefined ? 1 : error.status,
      output: `${error.stdout || ''}${error.stderr || ''}`
    };
  }
}

// Clean-tree control. Without this, a suite that fails for any reason -- or never
// runs at all -- would look like a harness that rejects every mutation.
const clean = runSuite();
assert.equal(
  clean.code,
  0,
  `clean-tree control failed: npm test must pass on an unmutated copy before any rejection is credited:\n${clean.output}`
);

for (const mutation of MUTATIONS) {
  const target = path.join(checkout, mutation.file);
  const original = fs.readFileSync(target, 'utf8');
  const occurrences = original.split(mutation.before).length - 1;

  assert.equal(
    occurrences,
    1,
    `${mutation.file}: mutation anchor matched ${occurrences} times, expected exactly 1 -- refresh the anchor in scripts/test-gate-mutations.js`
  );

  fs.writeFileSync(target, original.replace(mutation.before, mutation.after));
  const mutated = runSuite();
  fs.writeFileSync(target, original);

  assert.notEqual(
    mutated.code,
    0,
    `npm test accepted a planted defect in ${mutation.file} (${mutation.defect}): the suite does not gate\n${mutated.output}`
  );

  // Attribute the rejection to the runner that owns the defect. `npm test` echoes
  // every runner path in its command banner, so a bare substring match would be
  // satisfied by the echo alone; require a real stack frame (path plus line and
  // column) inside the isolated checkout instead.
  const frame = new RegExp(`${escapeRegExp(path.join(checkout, mutation.runner))}:\\d+:\\d+`);
  assert.ok(
    frame.test(mutated.output),
    `npm test rejected the ${mutation.file} defect (${mutation.defect}), but ${mutation.runner} never reported it -- the rejection came from elsewhere:\n${mutated.output}`
  );
  assert.ok(
    mutated.output.includes('AssertionError'),
    `${mutation.runner} must reject the ${mutation.file} defect (${mutation.defect}) by assertion, not by a crash or a missing toolchain:\n${mutated.output}`
  );
}

// Bookend control: the mutations must leave no residue behind them.
const restored = runSuite();
assert.equal(
  restored.code,
  0,
  `restored-tree control failed: npm test must pass again once every mutation is reverted:\n${restored.output}`
);

console.log(
  `gate mutation tests passed: npm test passes clean and rejects ${MUTATIONS.length} planted defects, one reported by each of the ${MUTATIONS.length} test runners.`
);
