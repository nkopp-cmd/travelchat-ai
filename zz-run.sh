npm ci --no-audit --no-fund --prefer-offline > npm.log 2>&1 || { tail -20 npm.log; exit 1; }
echo "== npm ok"
STORY_PIXELS_REPORT=1 npx vitest run __tests__/api/story-render-pixels.test.tsx 2>&1 | tail -90
npx vitest run __tests__/components/story-dialog-slides.test.tsx __tests__/components/story-generation-options.test.tsx __tests__/api/story-slides-r2.test.ts __tests__/api/story-render-access.test.tsx 2>&1 | tail -120
npx vitest run __tests__/api/zz-bench.test.tsx 2>&1 | grep -E "BENCH|Error|✓|✗|×|Tests"
npx tsc --noEmit | head -20
npx eslint components/itineraries/story-dialog.tsx lib/story-slide-loader.ts __tests__/helpers __tests__/api/story-render-pixels.test.tsx __tests__/components/story-dialog-slides.test.tsx "app/api/itineraries/[id]/story/route.tsx" | tail -30
node scripts/check-borderless.mjs | tail -3; node scripts/check-design-tokens.mjs | tail -5
