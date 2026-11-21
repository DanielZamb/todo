#!/bin/sh
# Usage: disk-guard.sh [batch]
# Exit 0: enough space. Exit 3: DISK STOP (under 10 GiB, or free space unreadable).
# Exit 4 (batch only): under 30 GiB, start no batch.
avail_kb=$(df -k /System/Volumes/Data 2>/dev/null | awk 'NR==2 {print $4}')
case "$avail_kb" in
  '' | *[!0-9]*)
    echo "DISK-GUARD STOP: could not read free space"
    exit 3
    ;;
esac
avail_gib=$(awk -v k="$avail_kb" 'BEGIN { printf "%.1f", k / 1048576 }')
if [ "$avail_kb" -lt 10485760 ]; then
  echo "DISK-GUARD STOP: ${avail_gib} GiB free, below the 10 GiB floor"
  exit 3
fi
if [ "$1" = "batch" ] && [ "$avail_kb" -lt 31457280 ]; then
  echo "DISK-GUARD HOLD: ${avail_gib} GiB free, below the 30 GiB batch floor"
  exit 4
fi
echo "disk-guard ok: ${avail_gib} GiB free"
