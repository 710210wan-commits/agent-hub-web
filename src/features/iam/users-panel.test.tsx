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

const grants = ["user.manage", "role.assign", "skill.use", "skill.create"];
const user = {
  id: "1a5e5509-c379-4556-b75e-c301726fb242",
  username: "operator",
  displayName: "测试运营",
  status: "active",
  authVersion: 3,
  mustChangePassword: false,
  roles: ["member"],
};
const member = { id: "member", permissions: ["skill.use"] };
const roles = [
  member,
  { id: "developer", permissions: ["skill.use", "skill.create"] },
  { id: "admin", permissions: ["user.manage", "role.assign", "extra"] },
];
const base = "/agent-api/api/iam";
const reply = (body: unknown, status = 200) => Response.json(body, { status });
const conflict = (code: string) => reply({ details: { code } }, 409);
const temporary = "Demo-Only-" + "码".repeat(8);
const request = vi.fn<(path: string, init: RequestInit) => Promise<Response>>();
let write: () => Promise<Response>;
const writes = () =>
  request.mock.calls.filter(
    ([, i]) => i.method === "POST" || i.method === "PATCH",
  );
beforeEach(() => {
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
  request.mockReset();
  write = async () =>
    reply(
      {
        user: {
          ...user,
          username: "alex",
          displayName: "新成员",
          mustChangePassword: true,
        },
      },
      201,
    );
  request.mockImplementation(async (path, init) => {
    if (init.method === "POST" || init.method === "PATCH") return write();
    if (path === base + "/roles") return reply({ roles });
    if (path === base + "/users?limit=25&offset=0")
      return reply({ users: [user], hasMore: false });
    throw Error("unexpected URL");
  });
  vi.stubGlobal("fetch", request);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
});
function show(capabilities = grants, authMode = "database") {
  const session = { id: "u", displayName: "Operator", authMode, capabilities };
  const status = vi.fn().mockResolvedValue({ user: session });
  render(
    <AuthProvider
      client={{ getAuthStatus: status, login: vi.fn(), logout: vi.fn() }}
    >
      <SettingsPageContent initialSection="users" />
    </AuthProvider>,
  );
  return status;
}
async function openCreate() {
  fireEvent.click(await screen.findByRole("button", { name: "新建用户" }));
  await screen.findByRole("checkbox", { name: /普通成员/ });
  return within(screen.getByRole("dialog"));
}
function fill(password = temporary) {
  for (const [name, value] of [
    ["用户名", "alex"],
    ["显示名称", "新成员"],
    ["临时密码", password],
  ]) {
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
  }
}
const create = () =>
  fireEvent.click(screen.getByRole("button", { name: "创建用户" }));

it.each([
  ["file", grants],
  ["database", ["role.assign"]],
  ["database", []],
] as const)("rejects direct access with %s %s", async (mode, permissions) => {
  show([...permissions], mode);
  await screen.findByRole("heading", { name: "设置" });
  expect(screen.queryByRole("tab", { name: "用户管理" })).toBeNull();
  expect(request).not.toHaveBeenCalled();
});
it("lists users without granting creation or requesting privileged roles", async () => {
  show(["user.manage"]);
  expect(await screen.findByText("测试运营")).toBeVisible();
  expect(screen.queryByRole("button", { name: "新建用户" })).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
});
it("pages using hasMore and shows pending and disabled states", async () => {
  request
    .mockResolvedValueOnce(reply({ users: [user], hasMore: true }))
    .mockResolvedValueOnce(
      reply({
        users: [{ ...user, status: "disabled", mustChangePassword: true }],
        hasMore: false,
      }),
    );
  show(["user.manage"]);
  await screen.findByText("测试运营");
  fireEvent.click(screen.getByRole("button", { name: "下一页" }));
  expect(await screen.findByText("待改密")).toBeVisible();
  expect(screen.getByText("已停用")).toBeVisible();
  expect(request.mock.calls[1][0]).toBe(base + "/users?limit=25&offset=25");
  expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
});
it("defaults to member, filters grants, validates, clears password and prevents duplicate POSTs", async () => {
  let finish!: (r: Response) => void;
  write = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  show();
  const modal = await openCreate();
  expect(modal.getByRole("checkbox", { name: /普通成员/ })).toBeChecked();
  expect(modal.queryByRole("checkbox", { name: /管理员/ })).toBeNull();
  const pw = modal.getByLabelText("临时密码");
  expect(pw).toHaveValue("");
  fill("too short");
  create();
  expect(writes()).toHaveLength(0);
  fireEvent.click(modal.getByRole("checkbox", { name: /开发者/ }));
  fill();
  create();
  expect(pw).toHaveValue("");
  fireEvent.submit(pw.closest("form")!);
  expect(writes()).toHaveLength(1);
  const [path, init] = writes()[0];
  expect(path).toBe(base + "/users");
  expect(init.credentials).toBe("same-origin");
  expect(JSON.parse(String(init.body))).toEqual({
    username: "alex",
    displayName: "新成员",
    temporaryPassword: temporary,
    roles: ["member", "developer"],
  });
  finish(
    reply(
      {
        user: {
          ...user,
          username: "alex",
          displayName: "新成员",
          mustChangePassword: true,
        },
      },
      201,
    ),
  );
  expect(await screen.findByText(/已创建.*alex/)).toBeVisible();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.textContent).not.toContain(temporary);
  // The notice renders before the reload effect dispatches the list request.
  await waitFor(() => {
    expect(
      request.mock.calls.filter(([url]) => url.includes("limit=")),
    ).toHaveLength(2);
  });
});
it("warns before assigning admin and discards the password on close", async () => {
  show([...grants, "extra"]);
  const modal = await openCreate();
  const admin = modal.getByRole("checkbox", { name: /管理员/ });
  expect(admin).not.toBeChecked();
  fireEvent.click(admin);
  expect(modal.getByText(/管理用户和分配角色/)).toBeVisible();
  fill();
  fireEvent.click(modal.getByText("取消"));
  expect((await openCreate()).getByLabelText("临时密码")).toHaveValue("");
});
it("handles a conflicting username without retaining a password", async () => {
  write = async () => conflict("ACCOUNT_CONFLICT");
  show();
  await openCreate();
  fill();
  create();
  expect(await screen.findByRole("alert")).toHaveTextContent(/用户名已存在/);
  expect(screen.getByLabelText("用户名")).toHaveValue("alex");
  expect(screen.getByLabelText("临时密码")).toHaveValue("");
});
it("reconciles lost responses by name without replaying creation", async () => {
  write = async () => {
    throw Error("lost");
  };
  show();
  await openCreate();
  fill();
  create();
  expect(await screen.findByRole("alert")).toHaveTextContent(/未确认/);
  expect(screen.getByRole("button", { name: "新建用户" })).toBeDisabled();
  request
    .mockResolvedValueOnce(reply({ users: [user], hasMore: true }))
    .mockResolvedValueOnce(
      reply({ users: [{ ...user, username: "ALEX" }], hasMore: false }),
    );
  fireEvent.click(screen.getByRole("button", { name: "核对账号" }));
  expect(await screen.findByText(/已找到.*ALEX/)).toBeVisible();
  expect(writes()).toHaveLength(1);
});
it.each([
  ["LAST_ADMIN", /至少保留/],
  ["STALE_VERSION", /已变更/],
])("protects status writes on %s", async (code, message) => {
  write = async () => conflict(code);
  show(["user.manage"]);
  fireEvent.click(await screen.findByRole("button", { name: "停用 operator" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/会话/)).toBeVisible();
  fireEvent.click(dialog.getByRole("button", { name: "确认停用" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(message);
  const [path, init] = writes()[0];
  expect(path).toBe(base + "/users/" + user.id);
  expect(JSON.parse(String(init.body))).toEqual({
    authVersion: 3,
    status: "disabled",
  });
  await waitFor(() =>
    expect(
      request.mock.calls.filter(([url]) => url.includes("limit=")),
    ).toHaveLength(2),
  );
});
it("rechecks the global session on 401 without leaking raw server errors", async () => {
  request.mockResolvedValueOnce(reply({ message: "upstream-detail" }, 401));
  const status = show(["user.manage"]);
  await screen.findByRole("alert");
  expect(status).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).not.toContain("upstream-detail");
});
