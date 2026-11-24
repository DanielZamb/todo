#!/bin/sh
# A fake `launchctl` for the lifecycle tests. It is never the real one: a test
# puts the folder holding this script, and nothing else, on the PATH of the
# todo-server it runs. It answers print, bootstrap and bootout about ONE
# throwaway service in one scratch HOME, keeps its state in numbers in plain
# files in FAKE_LAUNCHCTL_DIR (loaded, lingering, stop-lingers, busy), and
# appends every call to calls.log: the arguments, tab separated, one line per
# call. Anything it does not expect (another verb, a target or a plist that is
# not the test's own, a label that is not a throwaway one) is logged as
# UNEXPECTED and answers 64. It uses shell builtins only and deletes nothing.
set -u
dir=${FAKE_LAUNCHCTL_DIR:?}
uid=${FAKE_LAUNCHCTL_UID:?}
label=${FAKE_LAUNCHCTL_LABEL:?}
home=${FAKE_LAUNCHCTL_HOME:?}
verb=${1:-}
tab=$(printf '\t')

line=$verb
first=yes
for argument in "$@"; do
  if [ "$first" = yes ]; then
    first=no
  else
    line="$line$tab$argument"
  fi
done
printf '%s\n' "$line" >> "$dir/calls.log"

unexpected() {
  printf 'UNEXPECTED\n' >> "$dir/calls.log"
  printf 'fake launchctl: unexpected call\n' >&2
  exit 64
}

number() {
  value=0
  if [ -f "$1" ]; then read -r value < "$1"; fi
  printf '%s' "$value"
}

case "$label" in
  com.todo.server.t*) ;;
  *) unexpected ;;
esac
target="gui/$uid/$label"

case "$verb" in
  print)
    [ "$#" -eq 2 ] && [ "$2" = "$target" ] || unexpected
    lingering=$(number "$dir/lingering")
    if [ "$lingering" -gt 0 ]; then
      printf '%s\n' "$((lingering - 1))" > "$dir/lingering"
      exit 0
    fi
    if [ "$(number "$dir/loaded")" -eq 1 ]; then exit 0; fi
    printf 'Could not find service "%s" in domain for user gui: %s\n' "$label" "$uid" >&2
    exit 113
    ;;
  bootout)
    [ "$#" -eq 2 ] && [ "$2" = "$target" ] || unexpected
    if [ "$(number "$dir/loaded")" -ne 1 ]; then
      printf 'No such process\n' >&2
      exit 113
    fi
    printf '0\n' > "$dir/loaded"
    printf '%s\n' "$(number "$dir/stop-lingers")" > "$dir/lingering"
    exit 0
    ;;
  bootstrap)
    [ "$#" -eq 3 ] && [ "$2" = "gui/$uid" ] &&
      [ "$3" = "$home/Library/LaunchAgents/$label.plist" ] && [ -f "$3" ] ||
      unexpected
    busy=$(number "$dir/busy")
    if [ "$busy" -gt 0 ]; then
      printf '%s\n' "$((busy - 1))" > "$dir/busy"
      printf 'Bootstrap failed: 5: Input/output error\n' >&2
      exit 5
    fi
    printf '1\n' > "$dir/loaded"
    exit 0
    ;;
  *)
    unexpected
    ;;
esac
