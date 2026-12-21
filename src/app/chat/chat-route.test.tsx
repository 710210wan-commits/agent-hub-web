import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatTransport } from "@/features/chat/contracts/transport";
import { AuthBoundary } from "@/components/auth/auth-boundary";
import { AuthProvider } from "@/providers/auth-provider";
import { ModeProvider } from "@/providers/mode-provider";

import ChatRoute from "./page";

const mocks = vi.hoisted(() => {
  const replace = vi.fn();
  const push = vi.fn();
  const dailyLoadSession = vi.fn();
  const workLoadSession = vi.fn();
  const getAuthStatus = vi.fn();
  const loadSnapshot = vi.fn();
  const loadMessages = vi.fn();
  const createConversation = vi.fn();
  const submitTurn = vi.fn();
  const listEvents = vi.fn();
  const streamEvents = vi.fn(async function* () {});
  const cancelTurn = vi.fn();
  const dailyTransport: ChatTransport = {
    kind: "mock",
    capabilities: { selections: true, answerDeltas: true, resume: true },
    createRun: vi.fn(async () => ({ runId: "daily-run" })),
    streamRun: async function* () {
      yield { type: "answer.done", content: "日常回答" } as const;
    },
    abortRun: vi.fn(async () => undefined),
    sessions: {
      listSessions: vi.fn(async () => []),
      loadSession: dailyLoadSession,
    },
  };
  const workTransport: ChatTransport = {
    kind: "xiaozhi",
    capabilities: { selections: false, answerDeltas: true, resume: false },
    createRun: vi.fn(async () => ({
      runId: "work-run",
      sessionId: "thread/created",
    })),
    streamRun: async function* () {
      yield { type: "answer.done", content: "办公回答" } as const;
    },
    abortRun: vi.fn(async () => undefined),
    sessions: {
      listSessions: vi.fn(async () => []),
      loadSession: workLoadSession,
    },
  };
  const dailySessionClient = {
    listConversations: vi.fn(),
    createConversation,
    loadSnapshot,
    loadMessages,
    renameConversation: vi.fn(),
    deleteConversation: vi.fn(),
    submitTurn,
    listEvents,
    streamEvents,
    cancelTurn,
  };
  const globalAuthClient = {
    getAuthStatus,
    login: vi.fn(),

    logout: vi.fn(),
  };
  return {
    search: "mode=2",
    replace,
    push,
    dailyLoadSession,
    workLoadSession,
    getAuthStatus,
    loadSnapshot,
    loadMessages,
    createConversation,
    submitTurn,
    listEvents,
    streamEvents,
    cancelTurn,
    dailySessionClient,
    globalAuthClient,
    dailyTransport,
    workTransport,
    createChatTransport: vi.fn(() => dailyTransport),
    createProjectsNewTransport: vi.fn(() => dailyTransport),
    createXiaozhiTransport: vi.fn(() => workTransport),
    createDailySessionClient: vi.fn(() => dailySessionClient),
  };
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ push: mocks.push, replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/config/env", () => ({
  readPublicRuntimeConfig: () => ({
    transport: "mock",
    apiBaseUrl: "/agent-api",
    legacyFrontendUrl: "http://localhost:5000",
  }),
}));

vi.mock("@/features/chat/transports/create-transport", () => ({
  createChatTransport: mocks.createChatTransport,
}));

vi.mock("@/features/chat/transports/projects-new-transport", () => ({
  createProjectsNewTransport: mocks.createProjectsNewTransport,
}));

vi.mock("@/features/chat/transports/xiaozhi-transport", () => ({
  createXiaozhiTransport: mocks.createXiaozhiTransport,
}));

vi.mock("@/features/chat/transports/daily-session-client", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@/features/chat/transports/daily-session-client")
  >();
  return { ...actual, createDailySessionClient: mocks.createDailySessionClient };
});

function renderRoute() {
  return render(
    <AuthProvider client={mocks.globalAuthClient}>
      <ModeProvider>
        <AuthBoundary><ChatRoute /></AuthBoundary>
      </ModeProvider>
    </AuthProvider>,
  );
}

describe("ChatRoute", () => {
  beforeEach(() => {
    mocks.search = "mode=2";
    mocks.replace.mockClear();
    mocks.push.mockClear();
    mocks.dailyLoadSession.mockReset();
    mocks.workLoadSession.mockReset();
    mocks.createChatTransport.mockClear();
    mocks.createProjectsNewTransport.mockClear();
    mocks.createXiaozhiTransport.mockClear();
    mocks.createDailySessionClient.mockClear();
    mocks.getAuthStatus.mockReset().mockResolvedValue({
      user: {
        id: "daily-user",
        displayName: "日常用户",
        sessionExpiresAt: "2026-11-10T00:00:00.000Z",
      },
    });
    mocks.loadSnapshot.mockReset().mockResolvedValue({
      conversation: {
        conversationId: "10000000-0000-4000-8000-000000000001",
        scenarioId: "daily",
        agentKey: "agent-loop",
        title: "日常历史",
        status: "open",
        archivedAt: null,
        version: 1,
        lastEventSeq: "0",
        lastTurnIndex: "1",
        createdAt: "2026-11-09T00:00:00.000Z",
        updatedAt: "2026-11-09T01:00:00.000Z",
      },
      activeTurn: null,
      messages: [
        {
          messageId: "40000000-0000-4000-8000-000000000004",
          conversationId: "10000000-0000-4000-8000-000000000001",
          turnId: "20000000-0000-4000-8000-000000000002",
          ordinal: "2",
          role: "assistant",
          content: { kind: "text", text: "日常持久回答" },
          revision: 1,
          status: "committed",
          artifactRefs: [],
          capabilitySelection: null,
          createdAt: "2026-11-09T01:00:00.000Z",
        },
      ],
      nextCursor: null,
      lastEventSeq: "0",
    });
    mocks.loadMessages.mockReset();
    mocks.createConversation.mockReset().mockResolvedValue({
      conversation: {
        conversationId: "10000000-0000-4000-8000-000000000001",
        scenarioId: "daily",
        agentKey: "agent-loop",
        title: "首轮问题",
        status: "open",
        archivedAt: null,
        version: 1,
        lastEventSeq: "0",
        lastTurnIndex: "0",
        createdAt: "2026-11-09T00:00:00.000Z",
        updatedAt: "2026-11-09T00:00:00.000Z",
      },
      reused: false,
    });
    mocks.submitTurn.mockReset().mockResolvedValue({
      conversationId: "10000000-0000-4000-8000-000000000001",
      turnId: "20000000-0000-4000-8000-000000000002",
      taskId: "30000000-0000-4000-8000-000000000003",
      userMessageId: "40000000-0000-4000-8000-000000000004",
      acceptedEventSeq: "1",
      status: "queued",
      reused: false,
    });
    mocks.listEvents.mockReset().mockResolvedValue({
      events: [],
      nextAfterSeq: "0",
      lastEventSeq: "0",
      hasMore: false,
    });
    mocks.streamEvents.mockReset().mockImplementation(async function* () {});
    mocks.cancelTurn.mockReset();
    vi.stubEnv("NEXT_PUBLIC_E2E_SCENARIOS", "1");
  });

  it("renders work chat with the Xiaozhi transport", async () => {
    renderRoute();

    expect(await screen.findByRole("textbox", { name: "消息" })).toBeInTheDocument();
    expect(mocks.createXiaozhiTransport).toHaveBeenCalledOnce();
    expect(mocks.createChatTransport).not.toHaveBeenCalled();
  });

  it("keeps ordinary daily mode on the unified transport", async () => {
    mocks.search = "mode=1";
    renderRoute();

    expect(await screen.findByRole("textbox", { name: "消息" })).toBeInTheDocument();
    expect(mocks.createChatTransport).toHaveBeenCalledOnce();
    expect(mocks.createChatTransport).toHaveBeenCalledWith(expect.anything(), expect.any(Function));
    expect(mocks.createDailySessionClient).not.toHaveBeenCalled();
    expect(mocks.createXiaozhiTransport).not.toHaveBeenCalled();
  });

  it("loads a daily conversation into the interactive chat for continuation", async () => {
    mocks.search =
      "mode=daily&conversation=10000000-0000-4000-8000-000000000001";
    mocks.dailyLoadSession.mockResolvedValue({
      session: {
        id: "10000000-0000-4000-8000-000000000001",
        title: "日常历史",
        updatedAt: 2,
        isPinned: false,
      },
      messages: [
        { id: "m1", role: "user", content: "历史问题", createdAt: 1 },
        { id: "m2", role: "assistant", content: "日常持久回答", createdAt: 2 },
      ],
    });
    renderRoute();

    expect(await screen.findByText("日常持久回答")).toBeInTheDocument();
    expect(mocks.dailyLoadSession).toHaveBeenCalledWith(
      "10000000-0000-4000-8000-000000000001",
      expect.any(AbortSignal),
    );
    expect(mocks.loadSnapshot).not.toHaveBeenCalled();
    expect(mocks.createDailySessionClient).not.toHaveBeenCalled();
    expect(await screen.findByRole("textbox", { name: "消息" })).toBeInTheDocument();
  });

  it("replaces draft URL with the newly persisted daily conversation", async () => {
    mocks.search = "mode=1&draft=nonce-daily";
    vi.mocked(mocks.dailyTransport.createRun).mockResolvedValueOnce({
      runId: "daily-run",
      sessionId: "10000000-0000-4000-8000-000000000001",
    });
    renderRoute();
    fireEvent.change(await screen.findByRole("textbox", { name: "消息" }), {
      target: { value: "分析风险" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledOnce());
    const replaced = new URL(
      String(mocks.replace.mock.calls[0]?.[0]),
      "https://agent-hub.test",
    );
    expect(replaced.pathname).toBe("/chat");
    expect(replaced.searchParams.get("mode")).toBe("1");
    expect(replaced.searchParams.get("conversation")).toBe(
      "10000000-0000-4000-8000-000000000001",
    );
    expect(replaced.searchParams.has("draft")).toBe(false);
  });

  it("hydrates an assistant conversation through the canonical Daily client", async () => {
    mocks.search =
      "mode=1&assistant=resume-screening&conversation=10000000-0000-4000-8000-000000000001";
    renderRoute();

    expect(await screen.findByText("日常持久回答")).toBeInTheDocument();
    expect(mocks.loadSnapshot).toHaveBeenCalledWith(
      "10000000-0000-4000-8000-000000000001",
      expect.any(AbortSignal),
    );
    expect(screen.getByText("简历筛选助手")).toBeInTheDocument();
  });

  it("replaces the first assistant URL without restarting its canonical controller", async () => {
    mocks.search = "mode=1&assistant=resume-screening&panel=open";
    const view = renderRoute();

    fireEvent.change(await screen.findByRole("textbox", { name: "消息" }), {
      target: { value: "首轮问题" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledOnce());
    const replaced = new URL(
      String(mocks.replace.mock.calls[0]?.[0]),
      "https://agent-hub.test",
    );
    expect(replaced.pathname).toBe("/chat");
    expect(replaced.searchParams.get("mode")).toBe("1");
    expect(replaced.searchParams.get("conversation")).toBe(
      "10000000-0000-4000-8000-000000000001",
    );
    expect(replaced.searchParams.get("panel")).toBe("open");

    mocks.search =
      "mode=1&assistant=resume-screening&conversation=10000000-0000-4000-8000-000000000001&panel=open";
    view.rerender(
      <AuthProvider client={mocks.globalAuthClient}>
        <ModeProvider>
          <AuthBoundary><ChatRoute /></AuthBoundary>
        </ModeProvider>
      </AuthProvider>,
    );

    expect(mocks.createConversation).toHaveBeenCalledOnce();
    expect(mocks.submitTurn).toHaveBeenCalledOnce();
    expect(mocks.loadSnapshot).toHaveBeenCalledOnce();
  });

  it("never lets the E2E real-backend override replace work transport", async () => {
    mocks.search = "mode=2&backend=real";
    renderRoute();
    await screen.findByRole("textbox", { name: "消息" });
    expect(mocks.createXiaozhiTransport).toHaveBeenCalledOnce();
    expect(mocks.createProjectsNewTransport).not.toHaveBeenCalled();
  });

  it("loads work conversations only through the work transport", async () => {
    mocks.search = "mode=2&conversation=thread-work";
    mocks.workLoadSession.mockResolvedValue({
      session: {
        id: "thread-work",
        title: "历史会话",
        updatedAt: 2,
        isPinned: false,
      },
      messages: [
        { id: "m1", role: "user", content: "历史问题", createdAt: 1 },
        { id: "m2", role: "assistant", content: "历史回答", createdAt: 2 },
      ],
    });
    renderRoute();

    expect(await screen.findByText("历史回答")).toBeInTheDocument();
    expect(mocks.workLoadSession).toHaveBeenCalledWith(
      "thread-work",
      expect.any(AbortSignal),
    );
    expect(mocks.loadSnapshot).not.toHaveBeenCalled();
  });

  it("replaces draft URL with the newly persisted work conversation", async () => {
    mocks.search = "mode=2&draft=nonce-1&panel=open";
    renderRoute();
    fireEvent.change(await screen.findByRole("textbox", { name: "消息" }), {
      target: { value: "生成周报" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledOnce());
    const replaced = new URL(
      String(mocks.replace.mock.calls[0]?.[0]),
      "https://agent-hub.test",
    );
    expect(replaced.pathname).toBe("/chat");
    expect(replaced.searchParams.get("mode")).toBe("2");
    expect(replaced.searchParams.get("conversation")).toBe("thread/created");
    expect(replaced.searchParams.get("panel")).toBe("open");
    expect(replaced.searchParams.has("draft")).toBe(false);
  });

  it("keeps the active stream mounted when its new conversation reaches the URL", async () => {
    mocks.search = "mode=2&draft=nonce-live";
    const view = renderRoute();
    fireEvent.change(await screen.findByRole("textbox", { name: "消息" }), {
      target: { value: "保持当前回答" },
    });
    fireEvent.click(screen.getByRole("button", { name: "发送" }));
    expect(await screen.findByText("办公回答")).toBeInTheDocument();

    mocks.search = "mode=2&conversation=thread%2Fcreated";
    view.rerender(
      <AuthProvider client={mocks.globalAuthClient}>
        <ModeProvider>
          <AuthBoundary><ChatRoute /></AuthBoundary>
        </ModeProvider>
      </AuthProvider>,
    );

    expect(screen.getByText("办公回答")).toBeInTheDocument();
    expect(mocks.createXiaozhiTransport).toHaveBeenCalledOnce();
    expect(mocks.workLoadSession).not.toHaveBeenCalled();
  });
});
