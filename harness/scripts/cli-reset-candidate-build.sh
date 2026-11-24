#!/bin/sh
# M6-6. Builds candidate 15's CLI with the macOS login-password check swapped out, so `todo reset-passphrase` can run in a pair with no Directory
# Services call and no real password. TEST ONLY: the binary is never installed and its directory is a scratch folder.
#
#   cli-reset-candidate-build.sh <repo root> <candidate 15 git repo> <build dir> <stock candidate 15 bin directory>
#
# <build dir> must be a fresh directory under the user temp folder (so scripts/remove-scratch.sh can remove it). It receives
#   <build dir>/c15        a detached clone at the pin, installed offline, frozen, scriptless (as build.sh clone does)
#   <build dir>/stock      the retained stock `todo` and `todo-server`, copied after their sha256 matched the pinned digests
#   <build dir>/candidate  the bypass `todo` and the same stock `todo-server`, the directory the pair's candidate arm runs
#
# How the bypass is made. The swap is apps/cli/scripts/build-reset-probe.ts run on the clone with `--tree` and `--build-id`: it replaces the one
# module apps/cli/src/macos-password.ts (the same path in the clone) with a stub and asserts it swapped exactly one. The compile mirrors candidate 15's
# own scripts/compile.ts at the pin, which runs `bun build --compile <abs apps/cli/src/main.ts> --define TODO_BUILD_ID=<json build> --outfile <dest>`
# with TODO_BUILD_ID the full pin: the same entry point, the same bun target (standalone, `bun`), the same one define, no minify, no sourcemap, no
# external, no other flag. So the only difference from the stock binary is the swapped module, and `todo --version` prints the stock line. The pair
# proves the near-identity (cli-m66-candidate-identity) and records both sha256 values.
set -eu
pin=d9a9ef9a8f7f1c49ba309025d33016471389669f
stock_cli_sha=fff88ee1700f96b41af5caa381f60e8dd0717ae2129ca9263bbe256ed893a1b3
stock_server_sha=e7a4950796a41fd034fbf3ab0cace927cbb83026807ad74e8e0e980eea0d41e1
root=$1
source_repo=$2
build=$3
stock=$4
export TMPDIR="$build/tmp"
mkdir -p "$TMPDIR"
git clone --quiet --no-hardlinks --no-checkout "$source_repo" "$build/c15"
git -C "$build/c15" checkout --quiet --detach "$pin"
test "$(git -C "$build/c15" rev-parse HEAD)" = "$pin"
sh "$root/scripts/disk-guard.sh" batch
pnpm --dir "$build/c15" --filter '@todo/cli...' install --offline --frozen-lockfile --ignore-scripts
sh "$root/scripts/disk-guard.sh" batch
test "$(shasum -a 256 "$stock/todo" | cut -d ' ' -f 1)" = "$stock_cli_sha"
test "$(shasum -a 256 "$stock/todo-server" | cut -d ' ' -f 1)" = "$stock_server_sha"
mkdir -p "$build/stock" "$build/candidate"
cp "$stock/todo" "$build/stock/todo"
cp "$stock/todo-server" "$build/stock/todo-server"
cp "$stock/todo-server" "$build/candidate/todo-server"
bun "$root/apps/cli/scripts/build-reset-probe.ts" "$build/candidate/todo" --tree "$build/c15" --build-id "$pin"
shasum -a 256 "$build/stock/todo" "$build/candidate/todo" "$build/candidate/todo-server"
date -Iseconds
