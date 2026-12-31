import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

const EXT = '{js,mjs,cjs,ts,mts,cts,jsx,tsx}';
// These suites register with node:test. Both test:run and CI run them with Node.
// The CI inventory test verifies that every matching file runs in the native lane.
const EXCLUDE = ['scripts/**/*.test.mjs', 'node_modules', '.next', '.open-next', '.wrangler', 'dist', 'e2e/**', '.codex-*/**'];

// CI speed (2026-12-14): jsdom + @testing-library setup cost ~2/3 of vitest time, but logic, API and script tests
// need no DOM. They run in the `node` project with only the Next.js mocks; UI tests keep jsdom.
const NODE_TESTS = [
    `__tests__/*.{test,spec}.${EXT}`,
    `__tests__/{lib,api,scripts}/**/*.{test,spec}.${EXT}`,
    `scripts/**/*.{test,spec}.${EXT}`,
];
// Files inside the node folders that DO need a DOM. They run in the `dom-extra` project instead.
const DOM_IN_NODE_DIRS: string[] = [
    '__tests__/cloudflare-defer-scripts.test.ts',
    '__tests__/cloudflare-flight-split.test.ts',
    '__tests__/lib/blog-table-a11y.test.tsx',
    '__tests__/lib/funnel-analytics.test.ts',
    '__tests__/lib/gate-href.test.ts',
    '__tests__/lib/localley-map-style.test.ts',
    '__tests__/lib/places-readiness.test.ts',
    '__tests__/lib/planner-draft.test.ts',
    '__tests__/lib/season-table.test.tsx',
    '__tests__/lib/session-seed.test.tsx',
    '__tests__/lib/spot-analytics.test.ts',
    '__tests__/lib/subscription-actions.test.ts',
];

const resolve = {
    alias: {
        '@': path.resolve(__dirname, './'),
        'server-only': path.resolve(__dirname, './__tests__/stubs/server-only.ts'),
    },
};
const plugins = [react()];
// jsdom renders of whole pages pass 5 s on a loaded CI runner (#1170, #1488): a slow render is not a failure.
const DOM_TIMEOUT_MS = 20_000;
const domSetup = ['./vitest.setup.mocks.ts', './vitest.setup.ts'];

export default defineConfig({
    plugins,
    resolve,
    test: {
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            exclude: ['node_modules/', '.next/', 'vitest.config.ts', 'vitest.setup.ts', 'vitest.setup.mocks.ts'],
        },
        projects: [
            {
                plugins, resolve,
                test: {
                    name: 'node', environment: 'node', globals: true,
                    setupFiles: ['./vitest.setup.mocks.ts'],
                    include: NODE_TESTS,
                    exclude: [...EXCLUDE, ...DOM_IN_NODE_DIRS],
                },
            },
            {
                plugins, resolve,
                test: {
                    name: 'dom', environment: 'jsdom', globals: true, testTimeout: DOM_TIMEOUT_MS,
                    setupFiles: domSetup,
                    include: [`**/*.{test,spec}.${EXT}`],
                    exclude: [...EXCLUDE, ...NODE_TESTS],
                },
            },
            ...(DOM_IN_NODE_DIRS.length ? [{
                plugins, resolve,
                test: {
                    name: 'dom-extra', environment: 'jsdom' as const, globals: true, testTimeout: DOM_TIMEOUT_MS,
                    setupFiles: domSetup,
                    include: DOM_IN_NODE_DIRS,
                    exclude: EXCLUDE,
                },
            }] : []),
        ],
    },
});
