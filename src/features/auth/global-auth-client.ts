import { z, type ZodType } from "zod";

import type { SessionClient, SessionUser } from "@platform-iam/react";
export type GlobalAuthUser = SessionUser;
export type GlobalAuthClient = SessionClient;

export class GlobalAuthClientError extends Error {
  readonly status?: number;
  readonly code: string;

  constructor(input: { message: string; code: string; status?: number }) {
    super(input.message);
    this.name = "GlobalAuthClientError";
    this.code = input.code;
    this.status = input.status;
  }
}

const timestamp = z
  .string()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), "非法时间格式");

const UserSchema = z.object({
  id: z.string().min(1),
  displayName: z.string().min(1),
  capabilities: z.array(z.string().min(1)).optional(),
  authMode: z.enum(["database", "file"]).optional(),
  mustChangePassword: z.boolean().optional(),
  sessionExpiresAt: timestamp.optional(),
});

const AuthStatusSchema = z.object({ user: UserSchema });

const PasswordChallenge = z.object({
  details: z.object({
    code: z.literal("PASSWORD_CHANGE_REQUIRED"),
    user: UserSchema.extend({
      mustChangePassword: z.literal(true),
      capabilities: z.array(z.string()).max(0),
    }),
  }),
});

const LoginResponseSchema = z.object({
  success: z.literal(true),
  user: UserSchema,
});

const LogoutResponseSchema = z.object({ ok: z.literal(true) });

export interface GlobalAuthClientOptions {
  apiBaseUrl?: string;
  fetchFn?: typeof fetch;
}

export function createGlobalAuthClient(
  options: GlobalAuthClientOptions = {},
): GlobalAuthClient {
  const apiBaseUrl = normalizeSameOriginBase(
    options.apiBaseUrl ?? "/agent-api",
  );
  const fetchFn = options.fetchFn ?? fetch;

  async function request<T>(
    path: string,
    schema: ZodType<T>,
    init: RequestInit,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetchFn(`${apiBaseUrl}${path}`, {
        ...init,
        credentials: "same-origin",
        cache: "no-store",
        headers: {
          accept: "application/json",
          ...(init.body
            ? { "content-type": "application/json; charset=utf-8" }
            : {}),
          ...init.headers,
        },
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new GlobalAuthClientError({
        code: "NETWORK_ERROR",
        message: "网络请求失败，请检查后端服务是否已启动",
      });
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
    if (!response.ok) {
      const challenge =
        path === "/auth/me" && response.status === 401
          ? PasswordChallenge.safeParse(payload)
          : undefined;
      if (!challenge?.success) throw mapHttpError(response.status, payload);
      payload = { user: challenge.data.details.user };
    }

    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new GlobalAuthClientError({
        status: response.status,
        code: "INVALID_RESPONSE",
        message: "服务响应格式错误，请稍后重试",
      });
    }
    return parsed.data;
  }

  return {
    getAuthStatus(signal) {
      return request("/auth/me", AuthStatusSchema, { method: "GET", signal });
    },

    async login({ username, password }, signal) {
      const { user } = await request("/auth/login", LoginResponseSchema, {
        method: "POST",
        body: JSON.stringify({ username, password }),
        signal,
      });
      return { user };
    },

    async changePassword({ currentPassword, newPassword }, signal) {
      await request("/auth/change-password", LogoutResponseSchema, {
        method: "POST",
        signal,
        body: JSON.stringify({ currentPassword, newPassword }),
      });
    },
    async logout(signal) {
      await request("/auth/logout", LogoutResponseSchema, {
        method: "POST",
        signal,
      });
    },
  };
}

function normalizeSameOriginBase(raw: string): string {
  const unsafe =
    raw !== raw.trim() ||
    !raw.startsWith("/") ||
    raw.startsWith("//") ||
    /[\\?#\u0000-\u001f\u007f]/.test(raw);
  const parsed = unsafe ? null : new URL(raw, "https://agent-hub.local");
  if (
    !parsed ||
    parsed.origin !== "https://agent-hub.local" ||
    parsed.pathname !== raw
  ) {
    throw new Error("API 地址必须是同源路径");
  }
  return raw.replace(/\/+$/, "");
}

function mapHttpError(status: number, payload: unknown): GlobalAuthClientError {
  const error = payload as { error?: unknown; message?: unknown } | null;
  const upstreamMessage =
    status < 500 && typeof error?.message === "string"
      ? error.message
      : status < 500 && typeof error?.error === "string"
        ? error.error
        : undefined;
  const withMessage = (code: string, fallback: string) =>
    new GlobalAuthClientError({
      status,
      code,
      message: upstreamMessage ?? fallback,
    });
  switch (status) {
    case 400:
      return withMessage("INVALID_REQUEST", "请求无效，请检查输入");
    case 401:
      return withMessage("AUTH_REQUIRED", "登录状态已失效，请重新登录");
    case 429:
      return withMessage("LOGIN_RATE_LIMITED", "尝试过于频繁，请稍后重试");
    case 403:
      return withMessage(
        "ORIGIN_REJECTED",
        "请求来源校验失败，请联系管理员检查部署配置",
      );
    default:
      return withMessage("REQUEST_FAILED", "登录服务暂不可用，请稍后重试");
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
