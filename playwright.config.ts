import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig } from "@playwright/test";

const DB_PORT = 5434;
const FAKE_PORT = 5440;
const env = parseEnv(readFileSync(".env.test", "utf8")) as Record<string, string>;
env.DATABASE_URL = env.DATABASE_URL.replace(/:\d+\/postgres$/, `:${DB_PORT}/postgres`);
Object.assign(process.env, env);

export default defineConfig({
  testDir: "e2e",
  globalSetup: "./e2e/global-setup.ts",
  // All tests share one owner and one database, so they run one after another.
  fullyParallel: false,
  workers: 1,
  timeout: 20_000,
  expect: { timeout: 5_000 },
  reporter: [["list"]],
  // Requests that pass through a service worker escape page.route, so only install.spec.ts lets one run.
  use: { baseURL: env.BETTER_AUTH_URL, serviceWorkers: "block", actionTimeout: 5_000, navigationTimeout: 10_000, trace: "retain-on-failure" },
  projects: [{ name: "phone", use: { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true } }],
  webServer: [
    { command: `node --import tsx scripts/serve-local-db.ts ${DB_PORT}`, port: DB_PORT },
    { command: `node --import tsx scripts/serve-fake-services.ts ${FAKE_PORT}`, url: `http://127.0.0.1:${FAKE_PORT}/count` },
    { command: "node node_modules/next/dist/bin/next start -p 3100", port: 3100, env: { ...env, DB_POOL_MAX: "3" } },
  ],
});
