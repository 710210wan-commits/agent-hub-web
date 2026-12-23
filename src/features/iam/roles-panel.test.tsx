import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsPageContent } from "@/app/settings/settings-page";
import { AuthProvider } from "@/providers/auth-provider";

const base = "/agent-api/api/iam";
const current = {
  id: "9fa74414-f8cb-4364-867a-c47fe27c38b8",
  username: "sam",
  displayName: "小明",
  status: "active",
  mustChangePassword: false,
  roles: ["member", "developer"],
  authVersion: 8,
};
const directory = [
  { id: "developer", permissions: ["skill.use", "skill.create"] },
  { id: "hr", permissions: ["skill.use", "hr.export"] },
  { id: "member", permissions: ["skill.use"] },
  { id: "admin", permissions: ["role.assign", "user.manage", "skill.review"] },
];
const grants = [
  "user.manage",
  "role.assign",
  "skill.use",
  "skill.create",
  "hr.export",
];
let account: typeof current;
const request = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
let write: () => Promise<Response>;
const writes = () => request.mock.calls.filter(([, i]) => i.method === "PUT");
beforeEach(() => {
  vi.stubGlobal("fetch", request);
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  account = { ...current };
  write = async () => {
    const { roles } = JSON.parse(String(writes()[0][1].body));
    account = { ...account, authVersion: 9, roles };
    return Response.json({ user: account });
  };
  request.mockReset().mockImplementation(async (url, init) => {
    if (init.method === "PUT") return write();
    if (url === base + "/roles") return Response.json({ roles: directory });
    if (url === base + "/users?limit=25&offset=0")
      return Response.json({ users: [account], hasMore: false });
    throw Error("unexpected route");
  });
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  vi.unstubAllGlobals();
});
function show(section = "users", capabilities = grants, authMode = "database") {
  const status = vi
    .fn()
    .mockResolvedValue({
      user: { id: "actor", displayName: "operator", authMode, capabilities },
    });
  render(
    <AuthProvider
      client={{ getAuthStatus: status, login: vi.fn(), logout: vi.fn() }}
    >
      <SettingsPageContent initialSection={section} />
    </AuthProvider>,
  );
  return status;
}
const button = (name: string) => screen.getByRole("button", { name });
async function openEditor() {
  fireEvent.click(await screen.findByRole("button", { name: "调整角色 sam" }));
  return within(screen.getByRole("dialog"));
}
it("shows the read-only server matrix and only roles the actor may assign", async () => {
  show("roles");
  const matrix = within(
    await screen.findByRole("table", { name: "角色权限矩阵" }),
  );
  expect(matrix.getAllByRole("columnheader").map((n) => n.textContent)).toEqual(
    ["权限", "普通成员", "开发者", "人力资源"],
  );
  const edit = within(matrix.getByRole("row", { name: /创建 Skill/ }));
  expect(edit.getAllByRole("cell").map((n) => n.textContent)).toEqual([
    "无",
    "有",
    "无",
  ]);
  expect(matrix.queryByText("审核 Skill")).toBeNull();
  expect(matrix.queryByRole("checkbox")).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
it.each([
  ["file", grants],
  ["database", ["user.manage"]],
  ["database", []],
] as const)(
  "denies matrix deep link without database assignment grants %s %s",
  async (mode, permissions) => {
    show("roles", [...permissions], mode);
    await screen.findByText("模型设置");
    expect(screen.queryByRole("tab", { name: "权限矩阵" })).toBeNull();
    expect(request).not.toHaveBeenCalled();
  },
);
it("keeps management-only users out of role editing", async () => {
  show("users", ["user.manage"]);
  await screen.findByText("小明");
  expect(screen.queryByRole("button", { name: "调整角色 sam" })).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
it("unions overlapping grants, previews both deltas and submits full versioned assignments once", async () => {
  show();
  const modal = await openEditor();
  const developer = await modal.findByRole("checkbox", { name: "开发者" });
  expect(developer).toBeChecked();
  expect(modal.queryByRole("checkbox", { name: "管理员" })).toBeNull();
  expect(button("保存角色")).toBeDisabled();
  fireEvent.click(developer);
  fireEvent.click(modal.getByRole("checkbox", { name: "人力资源" }));
  expect(modal.getByLabelText("新增权限")).toHaveTextContent("导出 HR 结果");
  expect(modal.getByLabelText("移除权限")).toHaveTextContent("创建 Skill");
  expect(modal.getByLabelText("移除权限")).not.toHaveTextContent("使用 Skill");
  expect(modal.getByText(/重新登录/)).toBeVisible();
  const submit = button("保存角色");
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(writes()).toHaveLength(1);
  const [url, init] = writes()[0];
  expect(url).toBe(base + "/users/" + current.id + "/roles");
  expect(JSON.parse(String(init.body))).toEqual({
    roles: ["member", "hr"],
    authVersion: 8,
  });
  expect(await screen.findByText(/已更新.*sam/)).toBeVisible();
  expect(await screen.findByText("人力资源")).toBeVisible();
  expect(screen.queryByText("开发者")).toBeNull();
});
it("prevents dropping an original role outside the operator's grant set", async () => {
  account = { ...account, roles: ["admin", "member"] };
  show();
  const modal = await openEditor();
  expect(await modal.findByRole("alert")).toHaveTextContent(/超出/);
  expect(modal.queryByRole("checkbox")).toBeNull();
  expect(writes()).toHaveLength(0);
});
it("rejects empty selection and notes unchanged effective permissions when removing a redundant role", async () => {
  show();
  const modal = await openEditor();
  fireEvent.click(await modal.findByRole("checkbox", { name: "普通成员" }));
  expect(modal.getByText(/权限不变/)).toBeVisible();
  expect(button("保存角色")).toBeEnabled();
  fireEvent.click(modal.getByRole("checkbox", { name: "开发者" }));
  expect(button("保存角色")).toBeDisabled();
});
it.each([
  [409, "STALE_VERSION", /已变更/],
  [409, "LAST_ADMIN", /至少保留/],
  [403, "FORBIDDEN", /权限不足/],
] as const)("reads latest after %s %s", async (status, code, message) => {
  write = async () => {
    account = {
      ...account,
      displayName: "最新记录",
      roles: ["hr"],
      authVersion: 11,
    };
    return Response.json({ details: { code } }, { status });
  };
  show();
  const modal = await openEditor();
  fireEvent.click(await modal.findByRole("checkbox", { name: "开发者" }));
  fireEvent.click(button("保存角色"));
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  expect(await screen.findByText("最新记录")).toBeVisible();
  expect(screen.queryByText(/已更新/)).toBeNull();
  expect(writes()).toHaveLength(1);
});
it("keeps disabled users disabled and never sends a status change", async () => {
  account = { ...account, status: "disabled" };
  show();
  const modal = await openEditor();
  fireEvent.click(await modal.findByRole("checkbox", { name: "开发者" }));
  expect(modal.getByText(/仍保持停用/)).toBeVisible();
  fireEvent.click(button("保存角色"));
  await screen.findByText(/已更新.*sam/);
  expect(await screen.findByText("已停用")).toBeVisible();
  expect(JSON.parse(String(writes()[0][1].body))).toEqual({
    roles: ["member"],
    authVersion: 8,
  });
  expect(request.mock.calls.some(([, i]) => i.method === "PATCH")).toBe(false);
});
it("rechecks the list after a lost response without confirming or repeating the write", async () => {
  write = async () => {
    throw Error("lost");
  };
  show();
  const modal = await openEditor();
  fireEvent.click(await modal.findByRole("checkbox", { name: "开发者" }));
  fireEvent.click(button("保存角色"));
  expect(await screen.findByRole("alert")).toHaveTextContent(/未确认/);
  await waitFor(() =>
    expect(
      request.mock.calls.filter(([path]) => path.includes("limit=")),
    ).toHaveLength(2),
  );
  expect(writes()).toHaveLength(1);
});
