#!/bin/sh
# Usage: remove-scratch.sh <dir> <name-prefix>
# Deletes <dir> only if its real path is an immediate child of one of two folders, and its name starts with <name-prefix>:
#   - the real user temp folder (getconf DARWIN_USER_TEMP_DIR), or
#   - the .scratch folder of the checkout this script belongs to, found from the script's own location (never from the caller's
#     working directory, which would let a decoy checkout pass). A .scratch that is itself a symlink to elsewhere does not match.
# An empty prefix, a prefix with a slash or a leading dot, and a symlink are refused. Exit 0: deleted or already absent. Exit 4: refused.
# STANDING-ORDERS section 10: this is the only way an agent deletes a folder. A recursive rm typed by hand is refused by
# scripts/guard-bash.ts (P2 8e5e19ca).
set -u
dir=${1:?usage: remove-scratch.sh <dir> <name-prefix>}
prefix=${2:?usage: remove-scratch.sh <dir> <name-prefix>}
while [ "$dir" != "/" ] && [ "${dir%/}" != "$dir" ]; do
  dir=${dir%/}
done
case "$prefix" in
  '' | */* | .*) echo "remove-scratch: refused prefix '$prefix'" >&2; exit 4 ;;
esac
[ -e "$dir" ] || [ -L "$dir" ] || exit 0
if [ -L "$dir" ]; then
  echo "remove-scratch: refused symlink $dir" >&2
  exit 4
fi
real_temp=
if temp=$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null); then
  real_temp=$(cd "$temp" 2>/dev/null && pwd -P) || real_temp=
fi
root=$(cd "$(dirname "$0")/.." 2>/dev/null && pwd -P) || root=
scratch=
[ -n "$root" ] && scratch="$root/.scratch"
real_dir=$(cd "$dir" && pwd -P) || exit 4
parent=$(dirname "$real_dir")
name=$(basename "$real_dir")
if [ -z "$real_temp$scratch" ]; then
  echo "remove-scratch: no user temp folder and no checkout" >&2
  exit 4
fi
if [ "$parent" != "$real_temp" ] && [ "$parent" != "$scratch" ]; then
  echo "remove-scratch: refused $real_dir: not directly inside ${real_temp:-the user temp folder} or ${scratch:-the .scratch of a checkout}" >&2
  exit 4
fi
case "$name" in
  "$prefix"*) ;;
  *) echo "remove-scratch: refused $real_dir: name lacks prefix $prefix" >&2; exit 4 ;;
esac
rm -rf "$real_dir"
