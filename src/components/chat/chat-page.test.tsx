import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatStreamEvent } from "@/features/chat/contracts/events";
import { SessionNotFoundError } from "@/features/chat/contracts/session";
import type { ChatTransport } from "@/features/chat/contracts/transport";
import { AuthProvider } from "@/providers/auth-provider";
import { ModeProvider } from "@/providers/mode-provider";

import { ChatPage } from "./chat-page";
import { MessageContent } from "./message-content";

const navigation = vi.hoisted(() => ({ search: "mode=daily" }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

function makeTransport(
  kind: "mock" | "projects-new" | "xiaozhi",
  events: ChatStreamEvent[],
): ChatTransport & { createRun: ReturnType<typeof vi.fn> } {
  const createRun = vi.fn(async () => ({ runId: `${kind}-run` }));
  return {
    kind,
    capabilities: {
      selections: kind === "mock",
      answerDeltas: kind === "mock",
      resume: kind === "mock",
    },
    createRun,
    streamRun: async function* () {
      for (const event of events) yield event;
    },
    abortRun: vi.fn(async () => undefined),
  };
}

function renderChat(transport: ChatTransport) {
  return render(
    <AuthProvider>
      <ModeProvider>
        <ChatPage transport={transport} />
      </ModeProvider>
    </AuthProvider>,
  );
}

function submit(text = "分析本周风险") {
  fireEvent.change(screen.getByRole("textbox", { name: "消息" }), {
    target: { value: text },
  });
  fireEvent.click(screen.getByRole("button", { name: "发送" }));
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

describe("ChatPage", () => {
  beforeEach(() => {
    navigation.search = "mode=daily";
  });

  it("renders a minimal daily empty state with three prompts", () => {
    renderChat(makeTransport("mock", []));

    expect(screen.getByRole("heading", { name: "今天想聊些什么？" })).toBeInTheDocument();
    expect(screen.getAllByTestId("example-prompt")).toHaveLength(3);
    expect(screen.getByRole("button", { name: "附件（待接入）" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^知识库/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Skill/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^MCP/ })).toBeInTheDocument();
    expect(screen.queryByText(/能力介绍/)).not.toBeInTheDocument();
  });

  it("does not offer static capability choices on the legacy task transport", () => {
    renderChat(makeTransport("projects-new", []));
    expect(screen.getByRole("button", { name: /^知识库/ })).toBeDisabled();
    expect(screen.queryByRole("checkbox", { name: "项目资料库" })).not.toBeInTheDocument();
  });

  it("does not submit while a Chinese IME composition is being confirmed", () => {
    const transport = makeTransport("mock", []);
    renderChat(transport);
    const input = screen.getByRole("textbox", { name: "消息" });
    fireEvent.change(input, { target: { value: "中文输入" } });
    fireEvent.keyDown(input, { key: "Enter", code: "Enter", keyCode: 229, isComposing: true });

    expect(transport.createRun).not.toHaveBeenCalled();
    expect(input).toHaveValue("中文输入");
  });

  it("streams final Markdown and collapses completed activity steps", async () => {
    const transport = makeTransport("mock", [
      { type: "run.connected", runId: "mock-run" },
      {
        type: "activity.update",
        label: "正在读取项目资料",
        completedStepCount: 3,
      },
      { type: "answer.delta", delta: "**主要风险**" },
      { type: "answer.done" },
    ]);
    renderChat(transport);
    submit();

    expect(await screen.findByText("主要风险")).toBeInTheDocument();
    const processButton = screen.getByRole("button", { name: "展开工作过程" });
    expect(screen.getByText("已完成 3 个步骤")).toBeInTheDocument();
    fireEvent.click(processButton);
    expect(screen.getByText("已读取项目资料")).toBeInTheDocument();
  });

  it("keeps the current activity visible and records prior safe steps", async () => {
    renderChat(
      makeTransport("mock", [
        { type: "activity.update", label: "正在读取知识库" },
        { type: "activity.update", label: "正在调用天气查询" },
      ]),
    );
    submit();

    expect(await screen.findByText("正在调用天气查询")).toBeInTheDocument();
    expect(screen.getByText("已读取知识库")).toBeInTheDocument();
    expect(screen.getAllByTestId("activity-line")).toHaveLength(1);
  });

  it("shows current work before preserving a collapsed summary after completion", async () => {
    const releaseToolActivity = deferred();
    const releaseFinalAnswer = deferred();
    const transport: ChatTransport = {
      kind: "projects-new",
      capabilities: { selections: false, answerDeltas: false, resume: false },
      createRun: vi.fn(async () => ({ runId: "task-controlled" })),
      streamRun: async function* () {
        yield { type: "activity.update", label: "正在处理请求" } as const;
        await releaseToolActivity.promise;
        yield { type: "activity.update", label: "正在调用风险分析" } as const;
        await releaseFinalAnswer.promise;
        yield { type: "answer.done", content: "**最终结论**：风险可控" } as const;
      },
      abortRun: vi.fn(async () => undefined),
    };

    renderChat(transport);
    submit();

    expect(await screen.findByText("正在思考并规划下一步")).toBeInTheDocument();
    expect(screen.getAllByTestId("activity-line")).toHaveLength(1);

    releaseToolActivity.resolve();
    expect(await screen.findByText("正在调用风险分析")).toBeInTheDocument();
    expect(screen.getByText("已处理请求")).toBeInTheDocument();
    expect(screen.getAllByTestId("activity-line")).toHaveLength(1);

    releaseFinalAnswer.resolve();
    expect(await screen.findByText(/最终结论/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("工作已完成")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("activity-history")).not.toBeInTheDocument();
  });

  it("shows continue only for a stopped mock run", async () => {
    renderChat(
      makeTransport("mock", [
        { type: "answer.delta", delta: "部分正文" },
        { type: "run.stopped", reason: "生成已停止" },
      ]),
    );
    submit();

    expect(await screen.findByText("部分正文")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "继续生成" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重新生成" })).toBeInTheDocument();
  });

  it("hides continue for a stopped real run", async () => {
    renderChat(
      makeTransport("projects-new", [
        { type: "answer.done", content: "最终正文" },
        { type: "run.stopped", reason: "生成已停止" },
      ]),
    );
    submit();

    expect(await screen.findByText("生成已停止")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "继续生成" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "重新生成" })).toBeInTheDocument();
  });

  it("shows the truthful disconnected warning", async () => {
    renderChat(
      makeTransport("mock", [
        { type: "answer.delta", delta: "已保留正文" },
        {
          type: "run.disconnected",
          warning: "连接已断开，服务端任务可能仍在运行",
        },
      ]),
    );
    submit();

    expect(
      await screen.findByText("连接已断开，服务端任务可能仍在运行"),
    ).toBeInTheDocument();
    expect(screen.getByText("已保留正文")).toBeInTheDocument();
  });

  it("keeps the context-compaction notice visible after the answer completes", async () => {
    renderChat(
      makeTransport("projects-new", [
        { type: "run.connected", runId: "real-run" },
        { type: "activity.update", label: "正在调用SQL 查询" },
        {
          type: "notice.add",
          label: "已自动压缩上下文：占用 86% → 62%（12 条早期消息并入 3 组摘要）",
        },
        { type: "answer.done", content: "最终答案" },
      ]),
    );
    submit();

    expect(await screen.findByText("最终答案")).toBeInTheDocument();
    expect(
      screen.getByText(
        "已自动压缩上下文：占用 86% → 62%（12 条早期消息并入 3 组摘要）",
        { exact: false },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("正在调用SQL 查询")).not.toBeInTheDocument();
  });

  it("sends empty capability arrays from the legacy mock page", async () => {
    const transport = makeTransport("mock", [{ type: "answer.done", content: "完成" }]);
    renderChat(transport);
    submit();
    await waitFor(() => expect(transport.createRun).toHaveBeenCalledOnce());
    expect(transport.createRun).toHaveBeenCalledWith(expect.objectContaining({
      selection: { knowledgeBaseIds: [], skillIds: [], mcpServerIds: [] },
    }), expect.any(AbortSignal));
  });

  it("shows work capabilities as server-preconfigured and not selectable", () => {
    navigation.search = "mode=work";
    renderChat(makeTransport("xiaozhi", []));

    expect(
      screen.getByText("工作智能体已预配置知识库、Skill 与 MCP"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^知识库/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^Skill/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /^MCP/ })).toBeDisabled();
  });

  it("shows a missing persisted session without offering a replacement send", async () => {
    navigation.search = "mode=work";
    const transport = {
      ...makeTransport("xiaozhi", []),
      sessions: {
        listSessions: vi.fn(async () => []),
        loadSession: vi.fn(async () => {
          throw new SessionNotFoundError("missing");
        }),
      },
    };
    render(
      <AuthProvider>
        <ModeProvider>
          <ChatPage initialSessionId="missing" transport={transport} />
        </ModeProvider>
      </AuthProvider>,
    );

    expect(await screen.findByText("会话不存在或已删除")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "消息" })).not.toBeInTheDocument();
    expect(transport.createRun).not.toHaveBeenCalled();
  });
});

describe("MessageContent", () => {
  it("renders partial Markdown without throwing", () => {
    render(<MessageContent content="**尚未闭合" />);
    expect(screen.getByText("**尚未闭合")).toBeInTheDocument();
  });

  it("renders structured Markdown with a scrollable table region", () => {
    const content = [
      "## 查询结果汇总",
      "",
      "| 步骤 | 查询对象 |",
      "| --- | --- |",
      "| 1 | `public.ais_current_states` |",
      "",
      "- 第一条观察",
      "- 第二条观察",
    ].join("\n");
    render(<MessageContent content={content} />);

    expect(screen.getByRole("heading", { level: 2, name: "查询结果汇总" })).toBeInTheDocument();
    const tableRegion = screen.getByRole("region", { name: "数据表格" });
    expect(tableRegion).toHaveClass("message-table-scroll");
    expect(tableRegion).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "查询对象" })).toBeInTheDocument();
    expect(screen.getByText("public.ais_current_states")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });

  it("keeps an unfinished streaming code fence readable", () => {
    render(<MessageContent content={"```ts\nconst partial = true"} streaming />);
    expect(screen.getByText("const partial = true")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("正在生成");
  });

  it("renders structured answers and keeps wide tables scrollable", () => {
    const { container } = render(
      <MessageContent
        content={[
          "## 索引的工作原理",
          "",
          "- 降低读取范围",
          "- 支持多表关联",
          "",
          "| 优点 | 说明 |",
          "| --- | --- |",
          "| 查询优化 | 快速定位记录 |",
        ].join("\n")}
      />,
    );

    expect(screen.getByRole("heading", { name: "索引的工作原理", level: 2 })).toBeInTheDocument();
    expect(screen.getByRole("list")).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(container.querySelector(".message-table-scroll > table")).toBeInTheDocument();
  });
});
