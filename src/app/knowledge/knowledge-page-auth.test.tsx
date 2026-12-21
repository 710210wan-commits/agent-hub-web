import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GlobalAuthClient } from "@/features/auth/global-auth-client";
import { KbApiError } from "@/lib/kb-api";
import { AuthProvider, useAuth } from "@/providers/auth-provider";
import { ModeProvider } from "@/providers/mode-provider";

import KnowledgePage from "./page";

vi.mock("next/navigation", () => ({
  usePathname: () => "/knowledge",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const listKbDatabases = vi.fn();

vi.mock("@/lib/kb-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/kb-api")>();
  return { ...actual, listKbDatabases: (...args: unknown[]) => listKbDatabases(...args) };
});

function createClientStub(
  overrides: Partial<GlobalAuthClient> = {},
): GlobalAuthClient {
  return {
    getAuthStatus: vi.fn().mockResolvedValue({ user: { id: "u", displayName: "测试" } }),
    login: vi.fn(),

    logout: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function AuthProbe() {
  const { status } = useAuth();
  return <span data-testid="auth-status">{status}</span>;
}

function renderPage(client: GlobalAuthClient) {
  return render(
    <AuthProvider client={client}>
      <AuthProbe />
      <ModeProvider>
        <KnowledgePage />
      </ModeProvider>
    </AuthProvider>,
  );
}

describe("知识库列表页 × 全局登录态（Task 6）", () => {
  beforeEach(() => {
    listKbDatabases.mockReset();
  });

  it.each([401, 502, 503])("KB %i only shows the local error", async status => {
    listKbDatabases.mockRejectedValue(new KbApiError(status === 401 ? "unauthorized" : "unavailable", status, "知识库暂不可用"));
    renderPage(createClientStub());
    expect(await screen.findByText("知识库暂不可用")).toBeInTheDocument();
    expect(screen.getByTestId("auth-status")).toHaveTextContent("authenticated");
    expect(screen.queryByText("去登录")).toBeNull();
  });

  it("完整登录态 + 正常数据：渲染知识库列表", async () => {
    listKbDatabases.mockResolvedValue([
      {
        kb_id: "kb-1",
        name: "制度库",
        description: "公司制度",
        type: "milvus",
        supports_documents: true,
      },
    ]);
    const client = createClientStub({
      getAuthStatus: vi.fn().mockResolvedValue({
        enabled: true,
        user: { id: "u-1", displayName: "张三" },
      }),
    });
    renderPage(client);

    await waitFor(() =>
      expect(screen.getByText("制度库")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("auth-status").textContent).toBe("authenticated");
    // 列表加载成功后显示「新建知识库」
    expect(
      screen.getByRole("button", { name: "新建知识库" }),
    ).toBeInTheDocument();
  });

  it("完整登录态 + 403：显示权限或 Origin 错误，但不退出", async () => {
    listKbDatabases.mockRejectedValue(
      new KbApiError(
        "unknown",
        403,
        "请求来源校验失败，请联系管理员检查部署配置",
      ),
    );
    const client = createClientStub({
      getAuthStatus: vi.fn().mockResolvedValue({
        enabled: true,
        user: { id: "u-1", displayName: "张三" },
      }),
    });
    renderPage(client);

    expect(
      await screen.findByText("请求来源校验失败，请联系管理员检查部署配置"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("auth-status").textContent).toBe("authenticated");
    expect(screen.queryByText("登录后使用知识库")).not.toBeInTheDocument();
  });
});
