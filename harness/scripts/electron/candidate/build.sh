#!/bin/sh
# Builds the candidate 15 verification host from a detached clone at the pin, with the tracked overlay patch,
# and unpacks the checked Electron runtime. No machine path lives here: every location is an argument.
#
#   build.sh clone  <repo root> <c15 source repo> <build dir> <electron zip> <electron SHASUMS256.txt>
#   build.sh build  <repo root> <build dir>
#
# <build dir> must be a fresh directory under the user temp folder (so scripts/remove-scratch.sh can remove it);
# the clone lands in <build dir>/c15 and the runtime in <build dir>/runtime. Installs are frozen, offline and
# scriptless. Candidate 15 is d9a9ef9a8f7f1c49ba309025d33016471389669f; Electron is 44.9.3.
set -eu
pin=d9a9ef9a8f7f1c49ba309025d33016471389669f
runtime_sha=113960c9bbaeb4c45e9d7080b2f94135a4b3c2cc285de312fb337fb834e3c34c
archive_sha=4af51382278d00291dfcda265eddd9bab6e98cebb09f46aadc8438bf606de162
step=$1
root=$2
here="$root/harness/scripts/electron/candidate"
case "$step" in
  clone)
    source_repo=$3; build=$4; archive=$5; sums=$6
    export TMPDIR="$build/tmp"; mkdir -p "$TMPDIR"
    git clone --quiet --no-hardlinks --no-checkout "$source_repo" "$build/c15"
    git -C "$build/c15" checkout --quiet --detach "$pin"
    test "$(git -C "$build/c15" rev-parse HEAD)" = "$pin"
    sh "$root/scripts/disk-guard.sh" batch
    pnpm --dir "$build/c15" --filter '@todo/electron...' install --offline --frozen-lockfile --ignore-scripts
    sh "$root/scripts/disk-guard.sh" batch
    test "$(awk '$2=="*electron-v44.9.3-darwin-arm64.zip" {print $1}' "$sums")" = "$archive_sha"
    test "$(shasum -a 256 "$archive" | cut -d ' ' -f 1)" = "$archive_sha"
    /usr/bin/ditto -x -k "$archive" "$build/runtime"
    test "$(shasum -a 256 "$build/runtime/Electron.app/Contents/MacOS/Electron" | cut -d ' ' -f 1)" = "$runtime_sha"
    date -Iseconds
    ;;
  build)
    build=$3
    export TMPDIR="$build/tmp"
    electron="$build/c15/apps/electron"
    # The overlay: the guarded host entry, the file-only preload, the blank-first loader (host-io.mjs) and the
    # policy fetch. The two new files come from the harness; the rest is the tracked patch.
    git -C "$build/c15" apply --check "$here/host-overlay.patch"
    git -C "$build/c15" apply "$here/host-overlay.patch"
    cp "$root/harness/src/cleanup-error.mjs" "$electron/scripts/cleanup-error.mjs"
    sed 's#"../../src/cleanup-error.mjs"#"./cleanup-error.mjs"#' "$root/harness/scripts/electron/host-io.mjs" > "$electron/scripts/host-io.mjs"
    git -C "$build/c15" diff --check
    pnpm --dir "$electron" exec bun build src/preload.ts --target=node --format=cjs --external=electron --outfile=dist/preload.cjs
    pnpm --dir "$electron" exec vite build
    pnpm --dir "$electron" exec bun scripts/build-graph-browser.ts
    TODO_ELECTRON_VERIFY_HOST=1 pnpm --dir "$electron" exec bun build scripts/write-host.ts --define 'TODO_BUILD_ID="d9a9ef9"' --target=node --format=esm --external=electron --outfile=dist/verification/write-host.mjs
    node --check "$electron/dist/verification/write-host.mjs"
    date -Iseconds
    ;;
  *) echo "usage: build.sh clone|build ..." >&2; exit 2 ;;
esac
