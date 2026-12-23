import { defineConfig } from "@playwright/test";
import daily from "./playwright.daily-sse-real.config";

const cwd = process.env.DSI_API_DIR;
const database = process.env.SESSION_TEST_DATABASE_URL;
if (!cwd || !database || !Array.isArray(daily.webServer)) {
  throw new Error(
    "DSI_API_DIR and a local SESSION_TEST_DATABASE_URL are required",
  );
}
if (Object.keys(process.env).some((key) => /^XIAOZHI_/i.test(key))) {
  throw new Error(
    "Remove Xiaozhi settings before running the isolated DSI suite",
  );
}

// Reuse the real HTTP + SSE harness, including its loopback endpoints and synthetic admin.
const [api, hub] = daily.webServer;
const redis = process.env.IAM_TEST_REDIS_URL;
const lab = process.env.IAM_TEST_LAB;
const dbUrl = new URL(database);
if (
  !["postgres:", "postgresql:"].includes(dbUrl.protocol) ||
  dbUrl.hostname !== "127.0.0.1" ||
  !/^\/dsi_session_test(?:_[a-z0-9_]+)?$/.test(dbUrl.pathname) ||
  dbUrl.search ||
  dbUrl.hash ||
  !redis ||
  !/^redis:\/\/127\.0\.0\.1:\d+\/0$/.test(redis) ||
  !lab ||
  !/^iam-t3-[a-f0-9]+$/.test(lab)
) {
  throw new Error(
    "Use an isolated IAM test database and marked loopback Redis",
  );
}
const secret = "synthetic-iam-browser-only-" + lab;
export default defineConfig({
  ...daily,
  globalTeardown: './e2e/fixtures/iam-teardown.ts',
  testMatch: [
    "iam.spec.ts",
    "daily-sse-real.spec.ts",
    "dsi-independent-auth.spec.ts",
  ],
  webServer: [
    {
      ...api,
      cwd,
      env: {
        SESSION_TEST_DATABASE_URL: database,
        DATABASE_URL: database,
        REDIS_URL: redis,
        IAM_TEST_REDIS_URL: redis,
        IAM_TEST_LAB: lab,
        DSI_AUTH_E2E: "1",
        IAM_E2E: "1",
        SKILL_MARKET_GATEWAY_HMAC_SECRET: secret,
      },
    },
    {
      ...hub,
      env: {
        ...hub.env,
        SKILL_MARKET_DAILY_ORIGIN: "http://127.0.0.1:3207",
        SKILL_MARKET_GATEWAY_HMAC_SECRET: secret,
      },
    },
  ],
  use: { ...daily.use, video: "off", trace: "off", screenshot: "off" },
});
