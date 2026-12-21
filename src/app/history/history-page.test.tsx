import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "@/providers/auth-provider";
import { ModeProvider } from "@/providers/mode-provider";

import HistoryPage from "./page";

const mocks = vi.hoisted(() => {
  const getAuthStatus = vi.fn();
  const logout = vi.fn();
  const listConversations = vi.fn();
  const createConversation = vi.fn();
  const renameConversation = vi.fn();
  const dailyClient = {
    listConversations,
    createConversation,
    loadSnapshot: vi.fn(),
    loadMessages: vi.fn(),
    renameConversation,
  };
  const globalAuthClient = {
    getAuthStatus,
    login: vi.fn(),

    logout,
  };
  return {
    search: "mode=1",
    push: vi.fn(),
    replace: vi.fn(),
    getAuthStatus,
    logout,
    listConversations,
    createConversation,
    renameConversation,
    dailyClient,
    globalAuthClient,
    createDailySessionClient: vi.fn(() => dailyClient),
  };
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/history",
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/features/chat/transports/daily-session-client", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/features/chat/transports/daily-session-client")
  >();
  return { ...actual, createDailySessionClient: mocks.createDailySessionClient };
});

function renderPage() {
  return render(
    <AuthProvider client={mocks.globalAuthClient}>
      <ModeProvider>
        <HistoryPage />
      </ModeProvider>
    </AuthProvider>,
  );
}

describe("HistoryPage", () => {
  beforeEach(() => {
    mocks.search = "mode=1";
    mocks.push.mockClear();
    mocks.replace.mockClear();
    mocks.getAuthStatus.mockReset().mockResolvedValue({
      user: {
        id: "daily-user",
        displayName: "日常用户",
        sessionExpiresAt: "2026-11-10T00:00:00.000Z",
      },
    });
    mocks.logout.mockReset().mockResolvedValue(undefined);
    mocks.listConversations.mockReset().mockResolvedValue({
      conversations: [],
      nextCursor: null,
    });
    mocks.createConversation.mockReset();
    mocks.renameConversation.mockReset();
    mocks.createDailySessionClient.mockClear();
  });

  it("shows authenticated daily history using the DSI session", async () => {
    mocks.search = "mode=daily";
    renderPage();

    expect(await screen.findByText("暂无决策历史会话")).toBeInTheDocument();
    expect(screen.getByText("日常用户")).toBeInTheDocument();
    expect(mocks.listConversations).toHaveBeenCalledOnce();
    expect(screen.getAllByRole("button", { name: "退出登录" })).toHaveLength(1);
    expect(
      screen.queryByRole("heading", { name: "登录日常会话" }),
    ).not.toBeInTheDocument();
  });

  it("does not list native history for a retired thread", () => {
    mocks.search = "mode=work&thread_id=old";
    renderPage();
    expect(mocks.replace).toHaveBeenCalledWith("/history?mode=1&notice=legacy-work");
    expect(mocks.createDailySessionClient).not.toHaveBeenCalled();
    expect(mocks.listConversations).not.toHaveBeenCalled();
  });
});
