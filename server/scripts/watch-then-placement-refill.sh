#!/bin/bash
set -e
LOG=/tmp/grammar-placement-refill.log
echo "[watcher] armed $(date)" | tee -a "$LOG"
while pgrep -f "node scripts/refill-grammar-mcq.js" >/dev/null 2>&1; do
  echo "[watcher] mcq refill still running $(date)" >> "$LOG"
  sleep 45
done
echo "[watcher] mcq refill done $(date); starting placement…" | tee -a "$LOG"
cd /Users/ianpark/my-script/server
exec node scripts/generate-grammar-placement.js --per-grade=40 2>&1 | tee -a "$LOG"
