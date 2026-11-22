#!/bin/sh
# Usage: gate-body.sh <clone> <temp root> <sha>
# The part of the clean-clone gate that runs under the machine lock: pnpm check,
# then the packaged phase. gate-clean-clone.sh starts it under lockf, so the two
# phases hold /tmp/todo-rewrite-check.lock together and no two gates overlap.
set -u
clone=${1:?usage: gate-body.sh <clone> <temp root> <sha>}
work=${2:?usage: gate-body.sh <clone> <temp root> <sha>}
sha=${3:?usage: gate-body.sh <clone> <temp root> <sha>}
cd "$clone" || exit 2
TMPDIR="$work/tmp"
export TMPDIR
phase=$(date +%s)
pnpm check
rc=$?
echo "gate: pnpm check exit $rc for $sha after $(($(date +%s) - phase)) s"
if [ "$rc" -ne 0 ]; then exit "$rc"; fi
phase=$(date +%s)
bun scripts/packaged/suite.ts all --root "$clone" --work "$work"
rc=$?
echo "gate: packaged exit $rc for $sha after $(($(date +%s) - phase)) s"
exit "$rc"
