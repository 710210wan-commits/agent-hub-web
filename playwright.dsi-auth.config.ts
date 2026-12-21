import { defineConfig } from "@playwright/test";
import daily from "./playwright.daily-sse-real.config";

const cwd = process.env.DSI_API_DIR;
const database = process.env.SESSION_TEST_DATABASE_URL;
if (!cwd || !database || !Array.isArray(daily.webServer)) {
  throw new Error("DSI_API_DIR and a local SESSION_TEST_DATABASE_URL are required");
}
if (Object.keys(process.env).some(key => /^XIAOZHI_/i.test(key))) {
  throw new Error("Remove Xiaozhi settings before running the isolated DSI suite");
}

// Reuse the real HTTP + SSE harness, including its loopback endpoints and synthetic admin.
const [api, hub] = daily.webServer;
export default defineConfig({
  ...daily,
  testMatch: ["daily-sse-real.spec.ts", "dsi-independent-auth.spec.ts"],
  webServer: [
    { ...api, cwd, env: { SESSION_TEST_DATABASE_URL: database, DSI_AUTH_E2E: "1" } },
    hub,
  ],
  use: { ...daily.use, trace: "off", screenshot: "off" },
});
