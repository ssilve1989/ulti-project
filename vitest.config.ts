import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const sharedIndex = fileURLToPath(
  new URL('./packages/shared/src/index.ts', import.meta.url),
);
const setupFile = fileURLToPath(new URL('./test/setup.ts', import.meta.url));
const botSetupFile = fileURLToPath(
  new URL('./test/setup-bot.ts', import.meta.url),
);

// Recording flow specs' Google Sheets traffic (pnpm test:record) talks to the
// real spreadsheet and paces itself under Google's per-minute quota, which can
// mean waiting out a full minute before a test's app starts. Replays don't.
const recordingSheets = process.env.NOCK_BACK_MODE === 'update';

export default defineConfig({
  resolve: {
    alias: {
      '@ulti-project/shared': sharedIndex,
    },
  },
  test: {
    chaiConfig: {
      truncateThreshold: 80,
    },
    // Root-only: coverage aggregates across every project below.
    coverage: {
      include: ['apps/bot/src/**/*.ts', 'packages/shared/src/**/*.ts'],
      exclude: [
        'apps/bot/src/slash-commands/**/*{-command.ts,.command.ts}',
        '**/*.module.ts',
        'apps/bot/src/test-utils/**',
        'apps/cli/**',
      ],
      provider: 'v8',
    },
    // The options below are inherited by every project via `extends: true`.
    pool: 'threads',
    // Every worker funnels transforms through the single main-thread Vite
    // server, so the default (cores - 1) oversubscribes it: half the cores
    // measured ~19% faster on a 12-core machine. A percentage, not a fixed
    // count, so it scales down on smaller CI runners.
    maxWorkers: '50%',
    // A recording run writes to one shared spreadsheet, so spec files run one
    // at a time: in parallel, two files can claim the same free row and record
    // each other's data, and each worker's quota pacer would only see its own
    // requests.
    ...(recordingSheets && {
      testTimeout: 150_000,
      hookTimeout: 150_000,
      fileParallelism: false,
    }),
    // Spec files share one module registry (no per-file re-evaluation). This is
    // ~2.8x faster than isolated runs; the trade-off is that specs must not leak
    // shared state — global mock resets (`vi.resetAllMocks`) and module mocks of
    // already-evaluated modules need care. `pnpm test:shuffle` guards against
    // order-dependence regressions.
    isolate: false,
    setupFiles: [setupFile],
    // One project per package, each rooted at the package directory. Test
    // discovery is anchored to `<package>/src`, so it cannot wander into nested
    // checkouts (git worktrees under `.claude/worktrees/`, stray clones) the way
    // a single repo-wide `**/*.spec.ts` glob does.
    projects: [
      {
        extends: true,
        test: {
          name: 'bot',
          root: './apps/bot',
          include: ['src/**/*.spec.ts'],
          setupFiles: [botSetupFile],
        },
      },
      {
        extends: true,
        test: {
          name: 'cli',
          root: './apps/cli',
          include: ['src/**/*.spec.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'shared',
          root: './packages/shared',
          include: ['src/**/*.spec.ts'],
        },
      },
    ],
  },
});
