import { expect, test } from "@playwright/test";
import { installGlobalAuthFixture } from "./fixtures/global-auth";

for (const [old, base] of [
  ["/chat?mode=2&conversation=old-id&draft=old#old","/chat"],
  ["/history?thread_id=old-id&mode=work","/history"],
  ["/skills/old-id?mode=2","/skills"],
  ["/skills/creator?mode=work&draftId=old-id","/skills"],
] as const) {
  test("retired resource stays separate " + old, async ({ page }) => {
    await installGlobalAuthFixture(page);
    const calls: string[] = [];
    page.on("request", request => {
      const { pathname } = new URL(request.url());
      if (/^\/(api\/|agent-api\/(?!auth\/))/.test(pathname)) calls.push(pathname);
    });
    await page.goto(old);
    await expect(page).toHaveURL(new URL(base + "?mode=1&notice=legacy-work", page.url()).href);
    await expect(page.getByRole("heading", { name: /未迁移/ })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: /未迁移/ })).toBeVisible();
    expect(calls).toEqual([]);
    const entry = page.getByRole("link", { name: /进入/ });
    await expect(entry).toHaveAttribute("href", base + "?mode=1");
    if (base === "/chat") {
      await entry.click();
      await expect(page.getByRole("textbox", { name: "消息" })).toBeVisible();
    }
  });
}

test("retired proxies do not exist", async ({ request }) => {
  for (const path of ["/api/work-agent/chat/threads", "/api/work-skills/api/skills"]) {
    expect((await request.get(path)).status()).toBe(404);
    expect((await request.post(path)).status()).toBe(404);
  }
});
