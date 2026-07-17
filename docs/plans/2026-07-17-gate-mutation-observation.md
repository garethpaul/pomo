# Gate Mutation Observation

Status: Completed

## Context

`scripts/check-local-contracts.js` proved that assertions were *present* in the
test sources, but nothing observed the suite executing and gating. Presence is
not execution, and three independent neuters shipped a real defect at exit 0
while every pinned literal stayed byte-identical:

- `verify` was pinned only by `.includes('npm run build')`, so reducing it to
  `npm run build` dropped `npm test` and `npm run lint` from the gate entirely.
- `test` was pinned only by per-runner `.includes(...)` substrings, so chaining
  the runners with `;` instead of `&&` kept every pin satisfied while the script
  exited with only the last runner's status.
- Neither pin constrains the runners' behaviour, so replacing `test-timer.js`'s
  `assert` binding left `package.json` and every pinned literal untouched and
  still gated nothing.

In each case a weakened duration guard in `js/timer.js` reached exit 0 with
`local-only contract checks passed.` printed beside the failure.

## Scope Boundaries

- Do not change Electron runtime behavior, IPC boundaries, timer semantics,
  renderer markup, or the exact dependency lockfile.
- Preserve Node 22 and Node 24 hosted verification and the existing contracts.
- Keep the regression suite independent of npm installation and Electron.

## Work Completed

- Add `scripts/test-gate-mutations.js`: plant one real behavioural defect per
  test runner in an isolated copy and require `npm test` to reject each one.
- Assert the clean copy passes before crediting any rejection, and assert it
  passes again afterwards, so universal failure cannot masquerade as detection.
- Attribute each rejection to the runner that owns the defect through a real
  stack frame (path plus line and column), because `npm test` echoes every
  runner path in its command banner and a bare substring match would be
  satisfied by the echo alone.
- Derive the required runner coverage from the `npm test` command itself, so an
  emptied or trimmed mutation table fails closed rather than reporting success.
- Run the gate from the Makefile as a prerequisite of `verify`, outside
  `npm run verify`, so it is not inside the composition it polices.
- Replace the substring pins on `lint`, `test`, and `verify` with closed-world
  exact equality on the strings npm actually executes.
- Extend the Makefile root regression to cover the new `gate-test` target.

## Verification Completed

- Under Node 22.22.0, `make check` passed clean: root tests, six planted defects
  rejected one per runner, the full suite, and the contract checks.
- Every neuter above was re-run against the new gate and rejected with a
  specific diagnostic: `the suite does not gate` for the `;`-chain and the
  `assert`-binding neuter, and the clean-tree control for a dropped `npm test`.
- Removing the gate script, removing its Makefile target, emptying the mutation
  table, and dropping a single runner's mutation each failed closed.
- A clean-tree control passed before and after every probe, so the rejections
  are detection rather than universal failure.
- Electron source, assets, renderer markup, and the lockfile stayed unchanged.
