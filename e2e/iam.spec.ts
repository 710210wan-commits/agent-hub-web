import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const origin = "http://127.0.0.1:3107";
const me = "/agent-api/auth/me";

async function login(page: Page, name: string, password: string) {
  await page.getByPlaceholder("请输入用户名").fill(name);
  await page.getByLabel("密码", { exact: true }).fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
}

async function skill(page: Page, path: string, status: number, data?: object) {
  const result = await page.request.fetch(
    "/api/skill-market" + path + "?mode=daily",
    {
      method: data ? "POST" : "GET",
      headers: { Origin: origin },
      data,
    },
  );
  expect(result.status(), path).toBe(status);
  return result.json();
}

test("IAM imported administrator provisions users, reviews and revokes Daily access", async ({
  page,
  browser,
}) => {
  test.setTimeout(150_000);
  await page.goto("/settings?mode=1&section=users");
  await login(page, "task7", "controlled-fixture-only");
  const create = page.getByRole("button", { name: "新建用户" });
  await expect(create).toBeVisible();
  expect((await (await page.request.get(me)).json()).user.authMode).toBe(
    "database",
  );
  const suffix = randomUUID().slice(0, 8);
  const developer = "dev-" + suffix;
  const member = "member-" + suffix;
  const modal = page.getByRole("dialog");
  const peers: Page[] = [];
  async function provision(name: string) {
    const initial = randomUUID(),
      next = randomUUID();
    await create.click();
    await modal.getByLabel("用户名").fill(name);
    await modal.getByLabel("显示名称").fill(name);
    await modal.getByLabel("临时密码").fill(initial);
    if (name !== member)
      await modal.getByRole("checkbox", { name: /开发者/ }).check();
    await modal.getByRole("button", { name: "创建用户" }).click();
    await expect(modal).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "停用 " + name }),
    ).toBeVisible();
    const user = await browser.newPage({ baseURL: origin });
    user.setDefaultTimeout(15000);
    peers.push(user);
    await user.goto("/chat?mode=1");
    await login(user, name, initial);
    await expect(
      user.getByRole("heading", { name: "修改初始密码" }),
    ).toBeVisible();
    for (const [label, value] of [
      ["当前密码", initial],
      ["新密码", next],
      ["确认新密码", next],
    ])
      await user.getByLabel(label, { exact: true }).fill(value);
    await user.getByRole("button", { name: "确认修改" }).click();
    await expect(user.getByRole("heading", { name: "登录" })).toBeVisible();
    expect((await user.request.get(me)).status()).toBe(401);
    await login(user, name, next);
    await expect(user.getByRole("textbox", { name: "消息" })).toBeVisible();
    return user;
  }
  try {
    const author = await provision(developer),
      reader = await provision(member);
    await skill(reader, "/drafts", 403);
    const name = "iam-notes-" + suffix;
    const { draft } = await skill(author, "/drafts", 201, {
      name,
      files: {
        "SKILL.md":
          "---\nname: " +
          name +
          "\ndescription: Summarize a supplied set of notes.\nallowed-tools: Read\n---\n\n# Notes\nSummarize notes only.\n",
      },
      metadata: {
        positiveExamples: ["summarize notes"],
        negativeExamples: ["other request"],
        scenarioIds: ["daily"],
      },
    });
    const peer = await provision("other-" + suffix);
    expect(await skill(peer, "/drafts", 200)).toEqual([]);
    await skill(peer, "/drafts/" + draft.id, 404);
    await skill(peer, "/drafts/" + draft.id + "/submit", 404, {});
    // Admin access by ID is deliberate. It does not confer authorship.
    expect(await skill(page, "/drafts", 200)).toEqual([]);
    const submission = await skill(
      author,
      "/drafts/" + draft.id + "/submit",
      201,
      {},
    );
    const base = "/submissions/" + submission.id;
    const approve = { decision: "approved", checklist: { definition: true } };
    await skill(author, base + "/review", 403, approve);
    for (const [query, expectedTrigger] of [
      ["summarize notes", true],
      ["other request", false],
    ])
      expect(
        (
          await skill(page, base + "/trigger-tests", 201, {
            query,
            expectedTrigger,
          })
        ).passed,
      ).toBe(true);
    await skill(page, base + "/review", 200, approve);
    const published = await skill(page, base + "/publish-and-enable", 201, {
      scopeType: "scenario",
      scopeId: "daily",
    });
    expect(published.installation.status).toBe("completed");
    const id = "market:" + published.publication.value.id;
    const catalog = await skill(reader, "/catalog", 200);
    const selected = catalog.items.find(
      (item: { id: string }) => item.id === id,
    );
    expect(selected?.availability.runnable).toBe(true);
    expect(selected?.title).toBeTruthy();
    await reader.reload();
    const picker = reader.getByRole("button", { name: /^Skill/ });
    await picker.click();
    await reader
      .getByRole("checkbox", { name: selected.title })
      .check({ timeout: 10000 });
    await picker.click();
    await reader.getByRole("textbox", { name: "消息" }).fill("summarize notes");
    const turn = reader.waitForResponse(
      (res) =>
        res.request().method() === "POST" && res.url().includes("/turns"),
    );
    await reader.getByRole("button", { name: "发送", exact: true }).click();
    const accepted = await turn;
    expect(
      accepted.request().postDataJSON().capabilitySelection.skillIds,
    ).toContain(id);
    expect(accepted.ok()).toBeTruthy();
    await expect(reader).toHaveURL(/conversation=[0-9a-f-]+/);
    const conversation = new URL(reader.url()).searchParams.get("conversation");
    await expect
      .poll(async () => {
        const res = await reader.request.get(
          "http://127.0.0.1:3207/__state/" + conversation,
        );
        expect(res.ok()).toBeTruthy();
        return res.json();
      }, { timeout: 12_000 })
      .toMatchObject({ turnStatus: "completed", errorCode: null, skillLoaded: true });
    await page.getByRole("button", { name: "调整角色 " + developer }).click();
    await modal.getByRole("checkbox", { name: /普通成员/ }).check();
    await modal.getByRole("checkbox", { name: /开发者/ }).uncheck();
    await modal.getByRole("button", { name: "保存角色" }).click();
    await expect(modal).toHaveCount(0);
    expect((await author.request.get(me)).status()).toBe(401);
    expect((await reader.request.get(me)).status()).toBe(200);
    await page.getByRole("button", { name: "停用 " + member }).click();
    await modal.getByRole("button", { name: "确认停用" }).click();
    await expect(
      page.getByRole("button", { name: "恢复 " + member }),
    ).toBeVisible();
    expect((await reader.request.get(me)).status()).toBe(401);
    expect((await page.request.get(me)).status()).toBe(200);
  } finally {
    await Promise.all(peers.map((peer) => peer.context().close()));
  }
});
