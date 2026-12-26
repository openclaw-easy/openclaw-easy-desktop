import { defineConfig } from "@playwright/test";

// Electron E2E suite. Every test starts the app with a new home folder and its
// own Gateway port (see e2e/fixtures.ts), so it never meets the OpenClaw of the
// person at this computer.
//
// Run with:
//   pnpm run test:e2e            (invisible window, single worker)
//   pnpm run test:e2e:headed     (visible window for debugging)
//
// Build before: the tests use `out/`, and `openclaw/dist/` for the assistant.

export default defineConfig({
  testDir: "./e2e",
  // Electron is heavy; one window at a time avoids GPU/window-server contention.
  workers: 1,
  fullyParallel: false,
  // Build artifacts are required; fail fast if a spec is mis-targeted.
  forbidOnly: !!process.env.CI,
  // A test that passes only the second time has found something.
  retries: 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: process.env.CI ? "retain-on-failure" : "off",
  },
});
