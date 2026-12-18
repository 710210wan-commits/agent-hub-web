import { defineConfig, devices } from "@playwright/test";

const origin = new URL(process.env.HR_PROFILE_E2E_API_ORIGIN ?? "http://127.0.0.1:3216");
if (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1" || !origin.port || origin.href !== origin.origin + "/") {
  throw new Error("HR_PROFILE_E2E_API_ORIGIN must identify the isolated loopback test backend");
}
if (!process.env.HR_PROFILE_E2E_DOCUMENT_DIR) throw new Error("Set HR_PROFILE_E2E_DOCUMENT_DIR to the synthetic document fixtures");

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["hr-resume-analysis.spec.ts"],
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:3116", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], channel: "chrome" } }],
  webServer: {
    command: "pnpm dev --hostname 127.0.0.1 --port 3116",
    url: "http://127.0.0.1:3116/assistants",
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_CHAT_TRANSPORT: "projects-new", NEXT_PUBLIC_AGENT_API_BASE: "/agent-api",
      NEXT_PUBLIC_LEGACY_FRONTEND_URL: "http://127.0.0.1:5000",
      AGENT_API_ORIGIN: origin.origin,
      SKILL_MARKET_DAILY_ORIGIN: "http://127.0.0.1:3999",
      SKILL_MARKET_GATEWAY_HMAC_SECRET: "test-only-skill-market-hmac-secret-32-bytes",
      SKILL_MARKET_PRINCIPAL_ID: "hr-profile-e2e", SKILL_MARKET_PRINCIPAL_ROLES: "admin",
    },
  },
});
