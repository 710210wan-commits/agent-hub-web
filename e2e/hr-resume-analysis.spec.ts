import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const fixtures = process.env.HR_PROFILE_E2E_DOCUMENT_DIR;
const api = "/agent-api/api/assistants/resume-analysis/profile-sessions";

async function signIn(page: Page) {
  await page.getByRole("textbox", { name: "用户名" }).fill("alice");
  await page.getByLabel("密码").fill("test-only-password");
  await page.getByRole("button", { name: "登录", exact: true }).click();
}

for (const document of [
  { name: "synthetic-resume.pdf", location: "第 1 页" },
  { name: "synthetic-resume.docx", location: "第 2 段", role: "Data Engineer" },
]) {
  test(`single-resume analysis restores ${document.name} with source evidence`, async ({ page }) => {
    test.skip(!fixtures, "Run with the isolated Task 5 backend and synthetic document directory");
    if (!fixtures) return;

    const streams: string[] = [];
    page.on("request", request => {
      const url = new URL(request.url());
      if (/\/conversations\/[^/]+\/(stream|events)$/.test(url.pathname)) streams.push(url.pathname);
    });
    await page.goto("/assistants");
    await signIn(page);
    await expect(page.getByRole("link", { name: /简历筛选助手/ })).toBeVisible();
    await page.getByRole("link", { name: /单份简历分析/ }).click();
    const upload = page.getByLabel("上传简历");
    await expect(upload).toBeEnabled();
    await upload.setInputFiles(path.join(fixtures, document.name));
    if (document.role) await page.getByLabel("目标岗位（选填）").fill(document.role);
    await page.getByRole("button", { name: "开始分析" }).click();
    await expect(page).toHaveURL(/assistant=resume-analysis&conversation=/);
    const conversationUrl = page.url();
    const id = new URL(conversationUrl).searchParams.get("conversation");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    await page.reload();
    await expect(page.getByRole("heading", { name: "画像摘要" })).toBeVisible({ timeout: 110_000 });
    await expect(page.getByRole("heading", { name: "候选标签" })).toBeVisible();
    if (document.role) await expect(page.getByRole("heading", { name: "匹配点" })).toBeVisible();
    else await expect(page.getByRole("heading", { name: "匹配点" })).toHaveCount(0);
    await page.getByText(/查看证据/).first().click();
    await expect(page.getByText(document.location, { exact: true }).first()).toBeVisible();

    await expect(page.getByText("连接已中断")).toHaveCount(0);
    expect(streams).toEqual([]);
    await page.goto("/history?mode=1");
    const group = page.getByRole("list", { name: "单份简历分析会话" });
    await group.locator(`a[href*="conversation=${id}"]`).click();
    await expect(page).toHaveURL(conversationUrl);
    await expect(page.getByRole("heading", { name: "画像摘要" })).toBeVisible();
    await page.goto("/history?mode=1");
    const row = group.locator("li").filter({ has: page.locator(`a[href*="conversation=${id}"]`) });
    page.once("dialog", dialog => void dialog.accept());
    await row.getByRole("button", { name: /^删除/ }).click();
    await expect(row).toHaveCount(0);
    await expect.poll(async () => (await page.request.get(`${api}/${id}`)).status()).toBe(404);
  });
}
