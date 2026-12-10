import { defineConfig, devices } from "@playwright/test";

/** Con varias copias del proyecto a la vez, cada una prueba la suya: SPRITEFOX_PORT=5181 npx playwright test. */
const PORT = process.env.SPRITEFOX_PORT ?? "5174";
const URL_ = `http://localhost:${PORT}`;

/** Tests de flujo contra el servidor de desarrollo (build web con el gancho window.__spritefox). */
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  use: {
    baseURL: URL_,
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } },
    // La app de macOS usa WKWebView: WebKit es el motor que de verdad se distribuye.
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
  ],
  webServer: {
    command: `npm run dev -- --port ${PORT}`,
    url: URL_,
    reuseExistingServer: true,
    timeout: 60_000,
  },
});
