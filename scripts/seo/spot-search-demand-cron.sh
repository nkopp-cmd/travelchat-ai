#!/usr/bin/env bash
# Push SD2: weekly refresh of lib/seo/spot-search-demand.json from GSC. Opens a ready PR when the list changed;
# the delivery autopilot merges it and the Gravity lane releases it. No change -> silent exit.
set -euo pipefail
REPO=/home/dev/projects/CyberLink/apps/Localley
WT=/home/dev/projects/CyberLink/codex-work/worktrees/localley-demandCron
BRANCH="seo/spot-search-demand-$(date -u +%Y%m%d)"
cleanup() { git -C "$REPO" worktree remove --force "$WT" 2>/dev/null || true; }
trap cleanup EXIT
git -C "$REPO" fetch -q origin main
cleanup
git -C "$REPO" worktree add -q -B "$BRANCH" "$WT" origin/main
cd "$WT"
node scripts/seo/spot-search-demand.mjs --write
git diff --quiet -- lib/seo/spot-search-demand.json && { cd "$REPO"; cleanup; git -C "$REPO" branch -q -D "$BRANCH"; exit 0; }
git add lib/seo/spot-search-demand.json
git commit -q -m "[builder] SD2: weekly GSC refresh of spot search-demand list"
git push -q -u origin "$BRANCH"
gh pr create --base main --head "$BRANCH" --title "[builder] SD2: weekly spot search-demand refresh $(date -u +%F)" \
  --body "Weekly GSC refresh (scripts/seo/spot-search-demand-cron.sh). Spot pages with a guide and >= 5 Google impressions in 30 days stay indexable (SD1)."
