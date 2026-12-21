import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("starts an explicitly located DSI API and the current frontend without legacy services", () => {
  const script = readFileSync("scripts/local-dev/start-all.bat", "utf8");
  expect(script).not.toMatch(/xiaozhi|admin123|docker compose|[a-z]:\\/i);
  expect(script).toContain("%~dp0");
  expect(script).toContain("DSI_API_DIR");
  expect(script).toContain("DSI_AUTH_ADMIN_FILE");
  expect(script).toContain("DSI_KB_ENABLED=false");
  expect(script).toContain("NEXT_PUBLIC_CHAT_TRANSPORT=projects-new");
  expect(script).toContain("PostgreSQL");
  expect(script).toContain("Redis");
  expect(script).toContain("pnpm dev");
});
