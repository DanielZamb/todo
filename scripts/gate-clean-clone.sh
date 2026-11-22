#!/bin/sh
# Usage: gate-clean-clone.sh <commit>
# Runs the commit gate on a fresh clone of the committed tree at <commit>,
# outside the repository, then deletes the clone.
#
# Phases, in order:
#   1. disk-guard in batch mode: a gate compiles about 3.3 GiB.
#   2. fresh clone, frozen offline install.
#   3. the packaged manifest check: every env-gated test file is in
#      scripts/packaged/tests.json with every variable it reads mapped (seconds).
#   4. under ONE lock hold, /tmp/todo-rewrite-check.lock (scripts/gate-body.sh):
#      pnpm check, then the packaged phase. It renders and checks the section 5
#      profile, runs the five isolation controls once (control 1 binds port
#      14310, so the 14310 lease must be held), builds every binary and fixture,
#      and runs every env-gated test file with zero skips allowed.
#
# Exit codes:
#   0   everything passed
#   2   setup error (clone, checkout, repository)
#   3   DISK STOP: under 10 GiB free, or free space unreadable
#   4   disk hold: under 30 GiB free, start no batch
#   N   pnpm install or pnpm check failed with N (the "gate: pnpm check exit" line)
#   10  manifest or file list wrong, or the commit has no scripts/packaged
#       (it predates the packaged suite: merge the line, then gate again)
#   11  isolation profile checksum or one of the five controls failed
#   12  a build failed or left no output
#   13  a test failed, was skipped or left no report
#   14  a process group or listener survived the run
#   130 interrupted, 143 terminated (the clone is still removed)
#
# To stop a gate, signal its process group. A TERM sent only to this shell waits for
# the lock-held body to end, because sh defers a trap while a foreground child runs.
set -u
commit=${1:?usage: gate-clean-clone.sh <commit>}
repo=$(git rev-parse --show-toplevel) || exit 2
sha=$(git -C "$repo" rev-parse --verify "$commit^{commit}") || exit 2
sh "$repo/scripts/disk-guard.sh" batch
rc=$?
if [ "$rc" -ne 0 ]; then exit "$rc"; fi
base=$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null) || exit 2
name="todo-gate-${sha}-$$"
work="${base}${name}"
clone="$work/tree"
remover="$repo/scripts/remove-scratch.sh"
cleanup() { cd / && sh "$remover" "$work" "$name"; }
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$work/tmp" || exit 2
git clone --quiet --no-hardlinks --no-checkout "$repo" "$clone" || exit 2
git -C "$clone" checkout --quiet --detach "$sha" || exit 2
echo "gate: commit $sha"
echo "gate: tree $(git -C "$clone" rev-parse "$sha^{tree}")"
started=$(date +%s)
cd "$clone" || exit 2
TMPDIR="$work/tmp" pnpm install --frozen-lockfile --offline --reporter=silent
rc=$?
if [ "$rc" -ne 0 ]; then
  echo "gate: pnpm check exit $rc for $sha"
  exit "$rc"
fi
if [ ! -f scripts/packaged/suite.ts ] || [ ! -f scripts/packaged/tests.json ]; then
  echo "gate: $sha predates the packaged suite (no scripts/packaged); merge the line that carries it, then gate again"
  echo "gate: packaged exit 10 for $sha"
  exit 10
fi
TMPDIR="$work/tmp" bun scripts/packaged/suite.ts check --root "$clone"
rc=$?
if [ "$rc" -ne 0 ]; then
  echo "gate: packaged exit $rc for $sha"
  exit "$rc"
fi
/usr/bin/lockf -k /tmp/todo-rewrite-check.lock sh "$repo/scripts/gate-body.sh" "$clone" "$work" "$sha"
rc=$?
echo "gate: exit $rc for $sha after $(($(date +%s) - started)) s"
exit "$rc"
