#!/bin/sh
# Usage: gate-clean-clone.sh <commit>
# Runs the commit gate on a fresh clone of the committed tree at <commit>,
# outside the repository, then deletes the clone. Prints the gate's exit code.
set -u
commit=${1:?usage: gate-clean-clone.sh <commit>}
repo=$(git rev-parse --show-toplevel) || exit 2
sha=$(git -C "$repo" rev-parse --verify "$commit^{commit}") || exit 2
sh "$repo/scripts/disk-guard.sh" || exit 3
base=$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null) || exit 2
name="todo-gate-${sha}-$$"
work="${base}${name}"
clone="$work/tree"
remover="$repo/scripts/remove-scratch.sh"
cleanup() { cd / && sh "$remover" "$work" "$name"; }
trap cleanup EXIT
mkdir -p "$work/tmp" || exit 2
git clone --quiet --no-hardlinks --no-checkout "$repo" "$clone" || exit 2
git -C "$clone" checkout --quiet --detach "$sha" || exit 2
echo "gate: commit $sha"
echo "gate: tree $(git -C "$clone" rev-parse "$sha^{tree}")"
cd "$clone" || exit 2
TMPDIR="$work/tmp" pnpm install --frozen-lockfile --offline --reporter=silent
rc=$?
if [ "$rc" -eq 0 ]; then
  TMPDIR="$work/tmp" /usr/bin/lockf -k /tmp/todo-rewrite-check.lock pnpm check
  rc=$?
fi
echo "gate: pnpm check exit $rc for $sha"
exit "$rc"
