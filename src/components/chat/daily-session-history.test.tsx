import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GlobalAuthClient } from "@/features/auth/global-auth-client";
import {
  DailySessionClientError,
  type DailySessionClient,
} from "@/features/chat/transports/daily-session-client";
import type { ConversationMetadata } from "@/features/chat/transports/daily-session-contract";
import { AuthProvider, useAuth } from "@/providers/auth-provider";

import { DailySessionHistory } from "./daily-session-history";

const FIRST_ID = "00000000-0000-4000-8000-000000000001";
const SECOND_ID = "00000000-0000-4000-8000-000000000002";
const push = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

function conversation(
  conversationId: string,
  overrides: Partial<ConversationMetadata> = {},
): ConversationMetadata {
  return {
    conversationId,
    scenarioId: "daily",
    agentKey: "agent-loop",
    title: "边境态势分析",
    status: "open",
    archivedAt: null,
    version: 1,
    lastEventSeq: "0",
    lastTurnIndex: "0",
    createdAt: "2026-11-09T00:00:00.000Z",
    updatedAt: "2026-11-09T01:02:00.000Z",
    ...overrides,
  };
}

function createClient(): DailySessionClient {
  return {
    listConversations: vi.fn().mockResolvedValue({
      conversations: [],
      nextCursor: null,
    }),
    createConversation: vi.fn(),
    loadSnapshot: vi.fn(),
    loadMessages: vi.fn(),
    renameConversation: vi.fn(),
    deleteConversation: vi.fn(),
    submitTurn: vi.fn(),
    listEvents: vi.fn(),
    streamEvents: vi.fn(),
    cancelTurn: vi.fn(),
  };
}

function createAuthClient(enabled = true): GlobalAuthClient {
  return {
    getAuthStatus: vi.fn().mockResolvedValue(
      enabled
        ? { enabled: true, user: { id: "user-1", displayName: "测试用户" } }
        : { enabled: false },
    ),
    login: vi.fn(),
    loginDemo: vi.fn(),
    logout: vi.fn(),
  };
}

function AuthStatusProbe() {
  const { status } = useAuth();
  return <output data-testid="auth-status">{status}</output>;
}

function renderHistory(
  client: DailySessionClient,
  authClient = createAuthClient(),
) {
  return render(
    <AuthProvider client={authClient}>
      <AuthStatusProbe />
      <DailySessionHistory client={client} />
    </AuthProvider>,
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

describe("DailySessionHistory", () => {
  beforeEach(() => {
    push.mockReset();
  });

  it("groups assistant conversations, keeps legacy DSI under 通用助手, and exposes Recents", async () => {
    const client = createClient();
    vi.mocked(client.listConversations).mockResolvedValue({
      conversations: [
        conversation(FIRST_ID, { title: "旧决策会话" }),
        conversation(SECOND_ID, {
          title: "后端工程师筛选",
          assistantId: "resume-screening",
          assistantVersion: 1,
        } as Partial<ConversationMetadata>),
      ],
      nextCursor: null,
    });

    renderHistory(client);

    const recents = await screen.findByRole("list", { name: "最近会话" });
    expect(within(recents).getAllByRole("link")).toHaveLength(2);
    expect(within(recents).getByText("简历筛选助手")).toBeInTheDocument();
    expect(within(recents).getByText("通用助手")).toBeInTheDocument();
    expect(recents.querySelectorAll("time[datetime]")).toHaveLength(2);
    expect(within(recents).getByRole("link", { name: /后端工程师筛选/ })).toHaveAttribute(
      "href",
      `/chat?mode=1&assistant=resume-screening&conversation=${SECOND_ID}`,
    );
    expect(within(recents).getByRole("link", { name: /旧决策会话/ })).toHaveAttribute(
      "href",
      `/chat?mode=1&conversation=${FIRST_ID}`,
    );
    const hrGroup = screen.getByRole("list", { name: "简历筛选助手会话" });
    expect(within(hrGroup).getByRole("link", { name: /后端工程师筛选/ })).toBeInTheDocument();
    expect(within(hrGroup).queryByRole("link", { name: /旧决策会话/ })).not.toBeInTheDocument();
    const generalGroup = screen.getByRole("list", { name: "决策历史会话" });
    expect(within(generalGroup).getByRole("link", { name: /旧决策会话/ })).toBeInTheDocument();
    expect(within(generalGroup).queryByRole("link", { name: /后端工程师筛选/ })).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "简历筛选助手" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "通用助手" })).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /旧决策会话/ })).not.toHaveLength(0);
  });

  it("groups single-resume analyses and links to their dedicated history view", async () => {
    const client = createClient();
    vi.mocked(client.listConversations).mockResolvedValue({
      conversations: [conversation(FIRST_ID, { title: "候选画像示例", assistantId: "resume-analysis", assistantVersion: 1 })],
      nextCursor: null,
    });
    renderHistory(client);
    const group = await screen.findByRole("list", { name: "单份简历分析会话" });
    expect(within(group).getByRole("link", { name: /候选画像示例/ })).toHaveAttribute(
      "href", `/chat?mode=1&assistant=resume-analysis&conversation=${FIRST_ID}`,
    );
    expect(within(await screen.findByRole("list", { name: "最近会话" })).getByText("单份简历分析")).toBeInTheDocument();
  });

  it("keeps regular Recents after deleting the last resume-screening conversation", async () => {
    const client = createClient();
    vi.mocked(client.listConversations).mockResolvedValue({
      conversations: [
        conversation(SECOND_ID, { title: "后端工程师筛选", assistantId: "resume-screening", assistantVersion: 1 }),
        conversation(FIRST_ID, { title: "保留的决策会话" }),
      ],
      nextCursor: null,
    });
    vi.mocked(client.deleteConversation).mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      renderHistory(client);
      fireEvent.click(await screen.findByRole("button", { name: "删除 后端工程师筛选" }));
      await waitFor(() => {
        expect(screen.queryByRole("list", { name: "简历筛选助手会话" })).not.toBeInTheDocument();
      });

      const recents = screen.getByRole("list", { name: "最近会话" });
      expect(within(recents).getAllByRole("link")).toHaveLength(1);
      expect(within(recents).getByRole("link", { name: /保留的决策会话/ })).toHaveAttribute(
        "href",
        `/chat?mode=1&conversation=${FIRST_ID}`,
      );
      expect(client.deleteConversation).toHaveBeenCalledExactlyOnceWith(SECOND_ID, expect.any(AbortSignal));
    } finally {
      confirm.mockRestore();
    }
  });

  it("shows loading, an empty state, then paginated links with encoded ids", async () => {
    const client = createClient();
    const initial = deferred<{
      conversations: ConversationMetadata[];
      nextCursor: string | null;
    }>();
    vi.mocked(client.listConversations)
      .mockReturnValueOnce(initial.promise)
      .mockResolvedValueOnce({
        conversations: [conversation(SECOND_ID, { title: "第二页" })],
        nextCursor: null,
      });

    renderHistory(client);
    expect(await screen.findByText("正在加载决策历史…")).toBeInTheDocument();

    await act(async () => {
      initial.resolve({ conversations: [], nextCursor: "opaque/+==" });
      await initial.promise;
    });
    expect(await screen.findByText("暂无决策历史会话")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    const list = await screen.findByRole("list", { name: "决策历史会话" });
    expect(within(list).getByRole("link", { name: /第二页/ })).toHaveAttribute(
      "href",
      `/chat?mode=1&conversation=${SECOND_ID}`,
    );
    expect(client.listConversations).toHaveBeenNthCalledWith(
      2,
      { cursor: "opaque/+==" },
      expect.any(AbortSignal),
    );
  });

  it("opens a fresh daily route without creating an empty conversation", async () => {
    const client = createClient();
    renderHistory(client);

    fireEvent.click(await screen.findByRole("button", { name: "新对话" }));
    expect(push).toHaveBeenCalledWith("/chat?mode=1");
    expect(client.createConversation).not.toHaveBeenCalled();
  });

  it("renames inline and refreshes the visible title after a conflict", async () => {
    const client = createClient();
    vi.mocked(client.listConversations)
      .mockResolvedValueOnce({
        conversations: [conversation(FIRST_ID)],
        nextCursor: null,
      })
      .mockResolvedValueOnce({
        conversations: [conversation(FIRST_ID, { title: "服务端新标题", version: 2 })],
        nextCursor: null,
      });
    vi.mocked(client.renameConversation).mockRejectedValue(
      new DailySessionClientError({ code: "CONFLICT", message: "secret", status: 409 }),
    );
    renderHistory(client);

    fireEvent.click(
      await screen.findByRole("button", { name: "重命名 边境态势分析" }),
    );
    const input = screen.getByRole("textbox", { name: "会话标题" });
    fireEvent.change(input, { target: { value: "本地新标题" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(await within(screen.getByRole("list", { name: "决策历史会话" })).findByText("服务端新标题")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("已刷新最新内容");
    expect(screen.getByRole("alert")).not.toHaveTextContent("secret");
  });

  it("shows safe list failures and supports retry", async () => {
    const client = createClient();
    vi.mocked(client.listConversations)
      .mockRejectedValueOnce(new Error("upstream secret"))
      .mockResolvedValueOnce({ conversations: [], nextCursor: null });
    renderHistory(client);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "决策历史加载失败，请稍后重试",
    );
    expect(screen.queryByText(/upstream secret/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重试加载" }));
    expect(await screen.findByText("暂无决策历史会话")).toBeInTheDocument();
  });

  it("shows a pagination failure beside loaded rows and allows retry", async () => {
    const client = createClient();
    vi.mocked(client.listConversations)
      .mockResolvedValueOnce({
        conversations: [conversation(FIRST_ID)],
        nextCursor: "next-page",
      })
      .mockRejectedValueOnce(new Error("upstream secret"))
      .mockResolvedValueOnce({
        conversations: [conversation(SECOND_ID, { title: "第二页" })],
        nextCursor: null,
      });
    renderHistory(client);

    const list = await screen.findByRole("list", { name: "决策历史会话" });
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "决策历史加载失败，请稍后重试",
    );
    expect(within(list).getByRole("link", { name: /边境态势分析/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));
    expect(await within(list).findByRole("link", { name: /第二页/ })).toBeInTheDocument();
  });

  it("invalidates the global identity when history pagination expires", async () => {
    const client = createClient();
    vi.mocked(client.listConversations)
      .mockResolvedValueOnce({
        conversations: [conversation(FIRST_ID)],
        nextCursor: "next-page",
      })
      .mockRejectedValueOnce(
        new DailySessionClientError({
          code: "AUTH_REQUIRED",
          message: "登录已失效",
          status: 401,
        }),
      );
    renderHistory(client);

    await screen.findByRole("button", { name: "删除 边境态势分析" });
    fireEvent.click(screen.getByRole("button", { name: "加载更多" }));

    await waitFor(() =>
      expect(screen.getByTestId("auth-status")).toHaveTextContent("anonymous"),
    );
    expect(screen.queryByText("边境态势分析")).not.toBeInTheDocument();
  });

  it("shows a full-login notice in demo mode without loading conversations", async () => {
    const client = createClient();
    renderHistory(client, createAuthClient(false));

    expect(
      await screen.findByRole("heading", { name: "完整登录后使用决策会话" }),
    ).toBeInTheDocument();
    expect(client.listConversations).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "退出登录" })).not.toBeInTheDocument();
  });
  it("cancels confirmation without deleting, then removes only the selected history row", async () => {
    const client = createClient();
    vi.mocked(client.listConversations).mockResolvedValue({ conversations: [conversation(FIRST_ID), conversation(SECOND_ID, { title: "保留会话" })], nextCursor: null });
    vi.mocked(client.deleteConversation).mockResolvedValue(undefined);
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    try {
      renderHistory(client);
      const button = await screen.findByRole("button", { name: "删除 边境态势分析" });
      const list = within(screen.getByRole("list", { name: "决策历史会话" }));
      fireEvent.click(button);
      expect(list.getByRole("link", { name: /边境态势分析/ })).toBeInTheDocument();
      expect(client.deleteConversation).not.toHaveBeenCalled();
      confirm.mockReturnValue(true);
      fireEvent.click(button);
      await waitFor(() => expect(screen.queryAllByRole("link", { name: /边境态势分析/ })).toHaveLength(0));
      expect(list.getByRole("link", { name: /保留会话/ })).toBeInTheDocument();
      expect(client.deleteConversation).toHaveBeenCalledWith(FIRST_ID, expect.any(AbortSignal));
    } finally { confirm.mockRestore(); }
  });

  it("keeps the history link and shows a safe message when deletion fails", async () => {
    const client = createClient();
    vi.mocked(client.listConversations).mockResolvedValue({ conversations: [conversation(FIRST_ID)], nextCursor: null });
    vi.mocked(client.deleteConversation).mockRejectedValue(new Error("private upstream detail"));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      renderHistory(client);
      fireEvent.click(await screen.findByRole("button", { name: "删除 边境态势分析" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("会话删除失败，请稍后重试");
      expect(within(screen.getByRole("list", { name: "决策历史会话" })).getByRole("link", { name: /边境态势分析/ })).toBeInTheDocument();
      expect(screen.queryByText("private upstream detail")).not.toBeInTheDocument();
    } finally { confirm.mockRestore(); }
  });

  it("shows the latest deletion error instead of a previous rename failure", async () => {
    const client = createClient();
    vi.mocked(client.listConversations).mockResolvedValue({ conversations: [conversation(FIRST_ID)], nextCursor: null });
    vi.mocked(client.renameConversation).mockRejectedValue(new DailySessionClientError({ status: 403, code: "FORBIDDEN", message: "重命名权限不足" }));
    vi.mocked(client.deleteConversation).mockRejectedValue(new DailySessionClientError({ status: 403, code: "FORBIDDEN", message: "删除权限不足" }));
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    try {
      renderHistory(client);
      fireEvent.click(await screen.findByRole("button", { name: "重命名 边境态势分析" }));
      fireEvent.click(screen.getByRole("button", { name: "保存" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("重命名权限不足");
      fireEvent.click(screen.getByRole("button", { name: "取消" }));
      fireEvent.click(screen.getByRole("button", { name: "删除 边境态势分析" }));
      await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("删除权限不足"));
      expect(screen.queryByText("重命名权限不足")).not.toBeInTheDocument();
    } finally { confirm.mockRestore(); }
  });

});
