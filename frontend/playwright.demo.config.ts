import { resolve } from "node:path";
import { defineConfig } from "@playwright/test";

// Records real API responses into dist-demo, then walks the built static site without a backend.
// Run through `make demo-site`, which builds dist-demo and prepares an isolated storage first.
export default defineConfig({
  testDir: "./demo",
  timeout: 900_000,
  expect: { timeout: 30_000 },
  workers: 1,
  reporter: [["list"]],
  use: { actionTimeout: 30_000, viewport: { width: 1440, height: 1000 }, trace: "retain-on-failure" },
  projects: [
    { name: "record", use: { baseURL: "http://127.0.0.1:5183/" } },
    { name: "replay", use: { baseURL: "http://127.0.0.1:4183/SpectraLab/" }, dependencies: ["record"] },
  ],
  webServer: [
    {
      command: "../.venv/bin/python ../scripts/dev.py",
      url: "http://127.0.0.1:5183/api/v1/health",
      timeout: 120_000,
      // dev.py stops the API, UI and worker itself when asked politely.
      gracefulShutdown: { signal: "SIGTERM", timeout: 15_000 },
      env: {
        VITE_DEMO: "record",
        API_PORT: "8011",
        UI_PORT: "5183",
        SPECTRALAB_ARTIFACTS_DIR: resolve(import.meta.dirname, "../.cache/demo-site/artifacts"),
        SPECTRALAB_MAX_PREDICTION_STORAGE_BYTES: "1000000000",
      },
    },
    {
      command: "npm exec -- vite preview --outDir dist-demo --base /SpectraLab/ --host 127.0.0.1 --port 4183 --strictPort",
      url: "http://127.0.0.1:4183/SpectraLab/",
      timeout: 60_000,
    },
  ],
});
