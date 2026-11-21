#!/bin/sh
# Usage: remove-scratch.sh <dir> <name-prefix>
# Deletes <dir> only if its real path is an immediate child of the real user
# temp folder (getconf DARWIN_USER_TEMP_DIR) and its name starts with
# <name-prefix>. Exit 0: deleted or already absent. Exit 4: refused.
set -u
dir=${1:?usage: remove-scratch.sh <dir> <name-prefix>}
prefix=${2:?usage: remove-scratch.sh <dir> <name-prefix>}
case "$prefix" in
  '' | */* | .*) echo "remove-scratch: refused prefix '$prefix'" >&2; exit 4 ;;
esac
[ -e "$dir" ] || [ -L "$dir" ] || exit 0
if [ -L "$dir" ]; then
  echo "remove-scratch: refused symlink $dir" >&2
  exit 4
fi
temp=$(getconf DARWIN_USER_TEMP_DIR 2>/dev/null) || { echo "remove-scratch: no user temp folder" >&2; exit 4; }
real_temp=$(cd "$temp" && pwd -P) || exit 4
real_dir=$(cd "$dir" && pwd -P) || exit 4
parent=$(dirname "$real_dir")
name=$(basename "$real_dir")
if [ "$parent" != "$real_temp" ]; then
  echo "remove-scratch: refused $real_dir: not directly inside $real_temp" >&2
  exit 4
fi
case "$name" in
  "$prefix"*) ;;
  *) echo "remove-scratch: refused $real_dir: name lacks prefix $prefix" >&2; exit 4 ;;
esac
rm -rf "$real_dir"
