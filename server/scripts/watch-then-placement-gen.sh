#!/bin/bash
# Wait for spiral bank expansion, then generate placement bank.
set -e
LOG=/tmp/grammar-placement-gen.log
echo "[watcher] armed at $(date)" | tee -a "$LOG"
while pgrep -f "node scripts/generate-grammar-bank.js --per-topic=30" >/dev/null 2>&1; do
  echo "[watcher] bank still running $(date)" >> "$LOG"
  sleep 45
done
echo "[watcher] bank gen finished at $(date); starting placement…" | tee -a "$LOG"
cd /Users/ianpark/my-script/server
exec node scripts/generate-grammar-placement.js --per-grade=40 2>&1 | tee -a "$LOG"
