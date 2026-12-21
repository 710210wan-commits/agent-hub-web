import { expect, test, type Page } from "@playwright/test";

const origin = "http://127.0.0.1:3107";
const api = "/agent-api";
const user = { username: "task7", password: "controlled-fixture-only" };

async function login(page: Page) {
  await page.goto("/chat?mode=1");
  await page.getByRole("textbox", { name: "用户名" }).fill(user.username);
  await page.getByLabel("密码").fill(user.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page.getByRole("textbox", { name: "消息" })).toBeVisible();
}

test("DSI login survives disabled KB, native history and HR navigation until logout", async ({ page }) => {
  const retired: string[] = [];
  page.context().on("request", request => {
    if (/xiaozhi|work-agent|auth\/(sms|exchange)/i.test(request.url())) retired.push(request.url());
  });
  await login(page);
  const me = () => page.request.get(api + "/auth/me");
  const identity = await (await me()).json();
  expect(identity.user.displayName).toBe("Daily E2E");
  await page.reload();
  await expect(page.getByRole("button", { name: "退出登录" })).toBeVisible();
  const catalog = await page.request.get(api + "/api/conversation-capabilities?scenarioId=daily");
  expect(catalog.status()).toBe(200);
  const sections = await catalog.json();
  expect(sections.knowledgeBases).toMatchObject({ status: "disabled", items: [] });
  expect(sections.skills.status).toBe("available");
  expect(sections.skills.items.length).toBeGreaterThan(0);
  expect(sections.mcpServers).toMatchObject({ status: "available", items: [] });
  const servers = await page.request.get(api + "/api/mcp/v1/servers", { headers: { Origin: origin } });
  expect(servers.status()).toBe(200);
  const kb = page.waitForResponse(res => res.url().includes("/api/kb/databases"));
  await page.goto("/knowledge");
  expect((await kb).status()).toBe(503);
  await expect(page.getByText("知识库暂不可用").first()).toBeVisible();
  expect((await (await me()).json()).user).toEqual(identity.user);
  await page.goto("/assistants");
  await page.getByRole("link", { name: /简历筛选助手/ }).click();
  await expect(page.getByLabel("上传岗位描述")).toBeAttached();
  const other = await page.context().newPage();
  await other.goto("/history?mode=1");
  await expect(other.getByRole("heading", { name: "历史对话" })).toBeVisible();
  await other.getByRole("button", { name: "退出登录" }).click();
  await expect(other.getByRole("heading", { name: "登录" })).toBeVisible();
  expect((await me()).status()).toBe(401);
  await page.reload();
  await expect(page.getByRole("heading", { name: "登录" })).toBeVisible();
  expect(retired).toEqual([]);
});

test("retired Work links never open a native conversation with the same id", async ({ page }) => {
  await login(page);
  const id = "00000000-0000-4000-8000-000000000077";
  const accessed: string[] = [];
  page.on("request", req => {
    if (req.url().includes("/agent-api/") && req.url().includes(id)) accessed.push(req.url());
  });
  await page.goto("/chat?mode=2&conversation=" + id);
  await expect(page.getByRole("heading", { name: /未迁移/ })).toBeVisible();
  await expect(page).toHaveURL(/notice=legacy-work$/);
  await page.reload();
  await expect(page.getByRole("heading", { name: /未迁移/ })).toBeVisible();
  expect(accessed).toEqual([]);
});

test("DSI rejects cross-origin login, forged owners and obsolete sign-in methods", async ({ request }) => {
  const post = (data: object, from = origin) => request.post(api + "/auth/login", {
    data, headers: { Origin: from },
  });
  expect((await post(user, "https://untrusted.invalid")).status()).toBe(403);
  for (const extra of [{ ownerKey: "xiaozhi:other" }, { mode: "sms" }, { code: "old" }]) {
    expect((await post({ ...user, ...extra })).status()).toBe(400);
  }
  expect((await post({ ...user, password: "incorrect" })).status()).toBe(401);
  expect((await request.get(api + "/auth/me")).status()).toBe(401);
});
