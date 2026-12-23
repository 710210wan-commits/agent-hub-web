import { z } from "zod";

export const roleLabels = {
  member: "普通成员",
  developer: "开发者",
  hr: "人力资源",
  admin: "管理员",
};
const roleId = z.enum(["member", "developer", "hr", "admin"]);
export type Role = z.infer<typeof roleId>;
const account = z.object({
  id: z.string().uuid(),
  username: z.string().min(1),
  displayName: z.string().min(1),
  roles: z.array(z.string()),
  authVersion: z.number().int().positive(),
  mustChangePassword: z.boolean(),
  status: z.enum(["active", "disabled"]),
});
const page = z.object({ users: z.array(account), hasMore: z.boolean() });
const summary = z.object({ user: account });
const directory = z.object({
  roles: z.array(
    z.object({ id: roleId, permissions: z.array(z.string().min(1)) }),
  ),
});
export type Account = z.infer<typeof account>;
export type UsersPage = z.infer<typeof page>;
export const pageSize = 25;
export const loginKey = (s: string) => s.normalize("NFKC").toLowerCase();
export function validLabel(s: string) {
  return (
    s.length > 0 && s.length <= 256 && s === s.trim() && !/\p{Cc}/u.test(s)
  );
}

export class AdminError extends Error {
  constructor(
    readonly status: number,
    code?: string,
  ) {
    const message =
      code === "ACCOUNT_CONFLICT"
        ? "用户名已存在，请更换用户名。"
        : code === "LAST_ADMIN"
          ? "至少保留一位可用管理员。请先确保另一位管理员已完成首次改密。"
          : code === "STALE_VERSION" || code === "UNCHANGED_STATUS"
            ? "账号状态或权限已变更，请核对最新记录。"
            : status === 401
              ? "请重新确认登录状态。"
              : status === 403
                ? "权限不足，无法执行此操作。"
                : status === 400
                  ? "请检查输入内容和角色。"
                  : status === 404
                    ? "账号不存在。"
                    : status === 429
                      ? "请求过于频繁，请稍后重试。"
                      : "用户服务暂不可用，请稍后重试。";
    super(message);
  }
}

async function request<T>(
  path: string,
  schema: z.ZodType<T>,
  signal: AbortSignal,
  method = "GET",
  data?: unknown,
) {
  let response: Response;
  try {
    response = await fetch("/agent-api/api/iam" + path, {
      method,
      signal,
      credentials: "same-origin",
      cache: "no-store",
      redirect: "error",
      ...(data
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data),
          }
        : {}),
    });
  } catch {
    throw new AdminError(0);
  }
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const err = z
      .object({ details: z.object({ code: z.string() }) })
      .safeParse(body);
    throw new AdminError(response.status, err.data?.details.code);
  }
  const result = schema.safeParse(body);
  if (!result.success || response.status !== (method === "POST" ? 201 : 200))
    throw new AdminError(0);
  return result.data;
}

export function listUsers(offset: number, signal: AbortSignal) {
  return request(
    "/users?limit=" + pageSize + "&offset=" + offset,
    page,
    signal,
  );
}

export type RoleDefinition = z.infer<typeof directory>["roles"][number];

export async function assignableRoles(
  grants: readonly string[],
  signal: AbortSignal,
) {
  const { roles } = await request("/roles", directory, signal);
  if (new Set(roles.map((r) => r.id)).size !== roles.length)
    throw new AdminError(0);
  return roleId.options.flatMap((id) =>
    roles.filter(
      (r) => r.id === id && r.permissions.every((p) => grants.includes(p)),
    ),
  );
}

export async function updateRoles(
  target: Account,
  roles: Role[],
  signal: AbortSignal,
) {
  const result = await request(
    "/users/" + encodeURIComponent(target.id) + "/roles",
    summary,
    signal,
    "PUT",
    {
      roles,
      authVersion: target.authVersion,
    },
  );
  if (
    result.user.id !== target.id ||
    result.user.roles.length !== roles.length ||
    !roles.every((id) => result.user.roles.includes(id))
  )
    throw new AdminError(0);
}

export function createUser(
  input: {
    username: string;
    displayName: string;
    roles: Role[];
    temporaryPassword: string;
  },
  signal: AbortSignal,
) {
  const { username, displayName, roles, temporaryPassword } = input;
  return request("/users", summary, signal, "POST", {
    username,
    displayName,
    roles,
    temporaryPassword,
  });
}
export function toggleStatus(user: Account, signal: AbortSignal) {
  return request(
    "/users/" + encodeURIComponent(user.id),
    summary,
    signal,
    "PATCH",
    {
      status: user.status === "active" ? "disabled" : "active",
      authVersion: user.authVersion,
    },
  );
}
