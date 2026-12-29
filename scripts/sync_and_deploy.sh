#!/usr/bin/env bash
# Sync the YouTube video wall, the most-watched list and the Gumroad figures; push to origin/main if changed.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
export PATH="${HOME}/.local/bin:${PATH}"

python3 "$ROOT/scripts/sync_youtube.py"
# These two only refresh figures: a failure keeps the previous ones and never blocks the video wall.
python3 "$ROOT/scripts/sync_popular.py" || echo "WARN: most-watched list not refreshed"
python3 "$ROOT/scripts/sync_gumroad.py" || echo "WARN: Gumroad figures not refreshed"

git add index.html assets/membership-stats.js
if git diff --cached --quiet; then
  echo "No changes; skip commit."
  exit 0
fi

git commit -m "Sync YouTube videos from @令狐AI複利實驗室"
git push origin main
echo "Pushed sync commit $(git rev-parse --short HEAD)"
