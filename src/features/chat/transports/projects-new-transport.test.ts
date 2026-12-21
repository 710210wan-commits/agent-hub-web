import { describe, expect, it, vi } from "vitest";

import type { ChatStreamEvent } from "../contracts/events";
import {
  SessionNotFoundError,
  type ChatSessionTransport,
} from "../contracts/session";
import type { ChatTransport } from "../contracts/transport";
import type { EventSourceLike } from "./event-source-stream";
import {
  createProjectsNewTransport,
  mapProjectsNewEvent,
} from "./projects-new-transport";

class FakeEventSource implements EventSourceLike {
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;

  close() {
    this.closed = true;
  }

  emit(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent<string>);
  }

  emitRaw(data: string) {
    this.onmessage?.({ data } as MessageEvent<string>);
  }

  fail() {
    this.onerror?.(new Event("error"));
  }
}

async function nextEvent(stream: AsyncIterable<ChatStreamEvent>) {
  return stream[Symbol.asyncIterator]().next();
}

const emptySelection = {
  knowledgeBaseIds: [],
  skillIds: [],
  mcpServerIds: [],
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("projects-new transport", () => {
  it("reports native 401 for create, history and stream without retrying expired streams", async () => {
    const onAuthRequired = vi.fn();
    const fetchFn = vi.fn().mockResolvedValue(new Response(null, { status: 401 }));
    const transport = createProjectsNewTransport({ apiBaseUrl: "/agent-api", fetchFn, onAuthRequired, resumeDelayMs: 1 });
    const input = { mode: "daily" as const, content: "测试", selection: emptySelection };
    await expect(transport.createRun(input)).rejects.toThrow();
    await expect(transport.sessions!.listSessions()).rejects.toThrow();
    await expect(transport.sessions!.loadSession("c")).rejects.toThrow();
    expect(onAuthRequired).toHaveBeenCalledTimes(3);
    fetchFn.mockResolvedValueOnce(Response.json({taskId:"t", conversationId:"c", turnId:"turn"}));
    await transport.createRun(input);
    const events = [];
    for await (const event of transport.streamRun("t")) events.push(event);
    expect(onAuthRequired).toHaveBeenCalledTimes(4);
    expect(fetchFn).toHaveBeenCalledTimes(5);
    expect(events).toEqual([]);
  });
  it("posts an empty-selection task to the current backend contract", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ taskId: "task-1", status: "running" }),
    );
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => new FakeEventSource(),
      idFactory: () => "fixed-id",
    });

    await expect(
      transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      }),
    ).resolves.toEqual({ runId: "task-1" });

    expect(fetchFn).toHaveBeenCalledOnce();
    expect(fetchFn).toHaveBeenCalledWith(
      "/agent-api/tasks",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          query: "分析风险",
          scenarioId: "daily",
          userId: "agent-hub-web",
          sessionId: "fixed-id",
          clientRequestId: "fixed-id",
        }),
      }),
    );
  });

  it("rejects work mode before calling the daily Agent Loop backend", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => new FakeEventSource(),
    });

    await expect(
      transport.createRun({
        // @ts-expect-error Deliberately simulate a stale caller.
        mode: "work",
        content: "生成办公报告",
        selection: emptySelection,
      }),
    ).rejects.toThrow("不支持该会话模式");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("rejects selected capabilities before issuing a request", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => new FakeEventSource(),
    });

    await expect(
      transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: {
          ...emptySelection,
          knowledgeBaseIds: ["kb-1"],
        },
      }),
    ).rejects.toThrow("当前后端尚未接入所选能力");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("shows a safe generic activity as soon as SSE connects", () => {
    expect(
      mapProjectsNewEvent({ type: "connected", taskId: "task-connected" }),
    ).toEqual([
      { type: "run.connected", runId: "task-connected" },
      { type: "activity.update", label: "正在理解问题并规划处理步骤" },
    ]);
  });

  it("maps only safe lifecycle summaries and the final answer", () => {
    expect(
      mapProjectsNewEvent({
        type: "context_load",
        phase: "start",
        displayName: "项目资料库",
      }),
    ).toEqual([
      {
        type: "activity.update",
        label: "正在读取项目资料库",
      },
    ]);
    expect(
      mapProjectsNewEvent({
        type: "tool_call",
        displayName: "天气查询",
        reason: "internal secret reasoning",
      }),
    ).toEqual([
      {
        type: "activity.update",
        label: "正在调用天气查询",
      },
    ]);
    expect(
      mapProjectsNewEvent({
        type: "assistant_message",
        message: { content: "raw chain of thought" },
      }),
    ).toEqual([]);
    expect(
      mapProjectsNewEvent({
        type: "loop_stop",
        result: { finalAnswer: "最终可见正文", stoppedBy: "final_answer" },
      }),
    ).toEqual([{ type: "answer.done", content: "最终可见正文" }]);

    expect(
      JSON.stringify(
        mapProjectsNewEvent({
          type: "tool_call",
          displayName: "天气查询",
          reason: "internal secret reasoning",
        }),
      ),
    ).not.toContain("internal secret reasoning");
  });

  it.each([
    [
      "final_answer",
      { finalAnswer: "最终可见正文", stoppedBy: "final_answer" },
      [{ type: "answer.done", content: "最终可见正文" }],
    ],
    [
      "max_turns",
      { finalAnswer: "达到轮次上限后的最终正文", stoppedBy: "max_turns" },
      [{ type: "answer.done", content: "达到轮次上限后的最终正文" }],
    ],
    [
      "model_error",
      { finalAnswer: "internal model error", stoppedBy: "model_error" },
      [{ type: "run.failed", message: "任务执行失败，请稍后重试" }],
    ],
    [
      "aborted",
      { finalAnswer: "partial internal answer", stoppedBy: "aborted" },
      [{ type: "run.stopped", reason: "生成已停止" }],
    ],
  ])("maps %s to one safe terminal event", (_name, result, expected) => {
    const mapped = mapProjectsNewEvent({
      type: "loop_stop",
      result: {
        ...result,
        reasoning: "internal secret reasoning",
        toolInput: "raw tool input",
      },
    });

    expect(mapped).toEqual(expected);
    expect(JSON.stringify(mapped)).not.toContain("internal secret reasoning");
    expect(JSON.stringify(mapped)).not.toContain("raw tool input");
  });

  it("maps context_compaction to a persistent notice without leaking internals", () => {
    expect(
      mapProjectsNewEvent({
        type: "context_compaction",
        watermark: "compact",
        initialPressureRatio: 0.86,
        pressureRatio: 0.62,
        compactedMessageCount: 12,
        compactedGroupCount: 3,
        summaryPreview: "内部摘要细节不应上屏",
      }),
    ).toEqual([
      {
        type: "notice.add",
        label: "已自动压缩上下文：占用 86% → 62%（12 条早期消息并入 3 组摘要）",
      },
    ]);

    expect(
      mapProjectsNewEvent({
        type: "context_compaction",
        watermark: "emergency",
        initialPressureRatio: 0.97,
        pressureRatio: 0.63,
        compactedMessageCount: 20,
        compactedGroupCount: 5,
      }),
    ).toEqual([
      {
        type: "notice.add",
        label: "已紧急压缩上下文：占用 97% → 63%（20 条早期消息并入 5 组摘要）",
      },
    ]);

    expect(mapProjectsNewEvent({ type: "context_compaction" })).toEqual([
      { type: "notice.add", label: "已自动压缩上下文" },
    ]);

    const mapped = mapProjectsNewEvent({
      type: "context_compaction",
      summaryPreview: "内部摘要细节不应上屏",
    });
    expect(JSON.stringify(mapped)).not.toContain("内部摘要细节不应上屏");
  });

  it("maps task_reflexion to a safe persistent retry notice", () => {
    expect(mapProjectsNewEvent({
      type: "task_reflexion",
      phase: "retry",
      attemptIndex: 1,
      nextAttemptIndex: 2,
      evaluationStatus: "failure",
      reflectionPersisted: true,
      reflection: { correction: "内部反思不应上屏" },
    })).toEqual([{
      type: "notice.add",
      label: "首次执行未通过检查，已保存修正经验，正在重新执行并再次验证",
    }]);
    expect(mapProjectsNewEvent({
      type: "task_reflexion",
      phase: "retry",
      evaluationStatus: "failure",
      reflectionPersisted: false,
    })).toEqual([{
      type: "notice.add",
      label: "首次执行未通过检查，正在根据真实错误重新执行并再次验证",
    }]);
    expect(mapProjectsNewEvent({ type: "task_reflexion", phase: "rechecked" })).toEqual([]);
  });

  it.each(["", "   "])(
    "fails safely when a successful terminal event has no visible answer (%j)",
    (finalAnswer) => {
      expect(
        mapProjectsNewEvent({
          type: "loop_stop",
          result: { finalAnswer, stoppedBy: "final_answer" },
        }),
      ).toEqual([
        { type: "run.failed", message: "任务未返回可显示内容，请重试" },
      ]);
    },
  );

  it("attempts abort and emits a truthful warning on EventSource failure", async () => {
    const source = new FakeEventSource();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true }));
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => source,
    });

    const pending = nextEvent(transport.streamRun("task-9"));
    await Promise.resolve();
    source.fail();

    await expect(pending).resolves.toEqual({
      done: false,
      value: {
        type: "run.disconnected",
        warning: "连接已断开，服务端任务可能仍在运行",
      },
    });
    expect(source.closed).toBe(true);
    expect(fetchFn).toHaveBeenCalledWith(
      "/agent-api/tasks/task-9/abort",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("emits disconnect immediately without waiting for a hanging abort", async () => {
    const source = new FakeEventSource();
    const fetchFn = vi.fn<typeof fetch>(() => new Promise(() => undefined));
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => source,
    });

    const pending = nextEvent(transport.streamRun("task-hangs"));
    await Promise.resolve();
    source.fail();

    await expect(
      Promise.race([
        pending,
        new Promise((resolve) => setTimeout(() => resolve("timeout"), 30)),
      ]),
    ).resolves.toEqual({
      done: false,
      value: {
        type: "run.disconnected",
        warning: "连接已断开，服务端任务可能仍在运行",
      },
    });
  });

  it("ignores malformed SSE data and continues with the next valid event", async () => {
    const source = new FakeEventSource();
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn: vi.fn<typeof fetch>(),
      eventSourceFactory: () => source,
    });
    const iterator = transport.streamRun("task-malformed")[Symbol.asyncIterator]();
    const next = iterator.next();
    await Promise.resolve();

    source.emitRaw("{not-json");
    source.emit({ type: "agent_turn" });

    await expect(next).resolves.toEqual({
      done: false,
      value: { type: "activity.update", label: "正在理解问题并规划处理步骤" },
    });
    await iterator.return?.();
    expect(source.closed).toBe(true);
  });

  it("closes the SSE iterator immediately after a terminal loop_stop", async () => {
    const source = new FakeEventSource();
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn: vi.fn<typeof fetch>(),
      eventSourceFactory: () => source,
    });
    const iterator = transport.streamRun("task-terminal")[Symbol.asyncIterator]();
    const first = iterator.next();
    await Promise.resolve();
    source.emit({
      type: "loop_stop",
      result: { finalAnswer: "最终正文", stoppedBy: "final_answer" },
    });

    await expect(first).resolves.toEqual({
      done: false,
      value: { type: "answer.done", content: "最终正文" },
    });
    source.emit({
      type: "loop_stop",
      result: { finalAnswer: "晚到正文", stoppedBy: "final_answer" },
    });
    await expect(iterator.next()).resolves.toEqual({ done: true, value: undefined });
    expect(source.closed).toBe(true);
  });

  it("recovers the final answer via watchdog poll when the stream goes silent", async () => {
    const source = new FakeEventSource();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        taskId: "task-w",
        status: "completed",
        result: { finalAnswer: "看门狗捞回的答案", stoppedBy: "final_answer" },
      }),
    );
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => source,
      watchdogIdleMs: 5,
    });

    await expect(nextEvent(transport.streamRun("task-w"))).resolves.toEqual({
      done: false,
      value: { type: "answer.done", content: "看门狗捞回的答案" },
    });
    expect(fetchFn).toHaveBeenCalledWith(
      "/agent-api/tasks/task-w",
      expect.objectContaining({ method: "GET" }),
    );
  }, 3000);

  it("reports failure via watchdog poll when the task failed silently", async () => {
    const source = new FakeEventSource();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({
        taskId: "task-f",
        status: "failed",
        result: { stoppedBy: "model_error" },
      }),
    );
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => source,
      watchdogIdleMs: 5,
    });

    await expect(nextEvent(transport.streamRun("task-f"))).resolves.toEqual({
      done: false,
      value: { type: "run.failed", message: "任务执行失败，请稍后重试" },
    });
  }, 3000);

  it("keeps waiting when the watchdog poll shows the task still running", async () => {
    const source = new FakeEventSource();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
      jsonResponse({ taskId: "task-r", status: "running" }),
    );
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => source,
      watchdogIdleMs: 5,
    });

    const pending = nextEvent(transport.streamRun("task-r"));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fetchFn).toHaveBeenCalled();

    source.emit({
      type: "loop_stop",
      result: { finalAnswer: "流后来恢复的正文", stoppedBy: "final_answer" },
    });
    await expect(pending).resolves.toEqual({
      done: false,
      value: { type: "answer.done", content: "流后来恢复的正文" },
    });
  }, 3000);

  it("sends an explicit abort request", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(jsonResponse({ ok: true }));
    const transport = createProjectsNewTransport({
      apiBaseUrl: "/agent-api",
      fetchFn,
      eventSourceFactory: () => new FakeEventSource(),
    });

    await transport.abortRun("task-2");

    expect(fetchFn).toHaveBeenCalledWith(
      "/agent-api/tasks/task-2/abort",
      expect.objectContaining({ method: "POST" }),
    );
  });

  describe("conversation pipeline", () => {
    function sseResponse(frames: Array<{ event: string; data: unknown }>, status = 200) {
      const body = frames
        .map((frame) => `event: ${frame.event}\ndata: ${JSON.stringify(frame.data)}\n\n`)
        .join("");
      return new Response(body, {
        status,
        headers: { "Content-Type": "text/event-stream" },
      });
    }

    it("adopts the canonical receipt and reuses the conversation on follow-up runs", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-2",
            conversationId: "conv-1",
            turnId: "turn-2",
            status: "running",
          }),
        );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
        idFactory: () => "fixed-id",
      });

      await expect(
        transport.createRun({
          mode: "daily",
          content: "分析风险",
          selection: emptySelection,
        }),
      ).resolves.toEqual({ runId: "task-1", sessionId: "conv-1" });

      await expect(
        transport.createRun({
          mode: "daily",
          content: "继续追问",
          selection: emptySelection,
          sessionId: "conv-1",
        }),
      ).resolves.toEqual({ runId: "task-2", sessionId: "conv-1" });

      expect(fetchFn).toHaveBeenLastCalledWith(
        "/agent-api/tasks",
        expect.objectContaining({
          body: JSON.stringify({
            query: "继续追问",
            scenarioId: "daily",
            userId: "agent-hub-web",
            sessionId: "fixed-id",
            conversationId: "conv-1",
            clientRequestId: "fixed-id",
          }),
        }),
      );
    });

    it("shows detailed safe progress before the first answer delta", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(jsonResponse({
          taskId: "task-1",
          conversationId: "conv-1",
          turnId: "turn-1",
          status: "running",
        }))
        .mockResolvedValueOnce(sseResponse([
          { event: "turn.started", data: { type: "turn.started", turnId: "turn-1" } },
          {
            event: "agent.progress",
            data: {
              type: "agent.progress",
              turnId: "turn-1",
              payload: {
                phase: "context_preparation",
                turn: 1,
                reasoning: "内部推理不应上屏",
              },
            },
          },
          {
            event: "agent.progress",
            data: {
              type: "agent.progress",
              turnId: "turn-1",
              payload: { phase: "model_processing", turn: 1 },
            },
          },
          {
            event: "tool.started",
            data: { type: "tool.started", turnId: "turn-1", payload: { toolName: "SqlQuery" } },
          },
          {
            event: "tool.completed",
            data: {
              type: "tool.completed",
              turnId: "turn-1",
              payload: { toolName: "SqlQuery", status: "failed", error: "内部错误不应上屏" },
            },
          },
          {
            event: "agent.progress",
            data: {
              type: "agent.progress",
              turnId: "turn-1",
              payload: { phase: "answer_review", turn: 2 },
            },
          },
          {
            event: "agent.progress",
            data: {
              type: "agent.progress",
              turnId: "turn-1",
              payload: { phase: "answer_revision", turn: 2 },
            },
          },
          {
            event: "agent.progress",
            data: {
              type: "agent.progress",
              turnId: "turn-1",
              payload: { phase: "unknown_future_phase", turn: 2 },
            },
          },
          {
            event: "output.started",
            data: { type: "output.started", turnId: "turn-1", payload: { mode: "append" } },
          },
          {
            event: "output.delta",
            data: { type: "output.delta", turnId: "turn-1", payload: { delta: "第一段答案" } },
          },
          { event: "turn.completed", data: { type: "turn.completed", turnId: "turn-1" } },
        ]));
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });
      await transport.createRun({
        mode: "daily",
        content: "写一篇长说明",
        selection: emptySelection,
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) events.push(event);

      expect(events).toEqual([
        { type: "activity.update", label: "正在理解问题并规划处理步骤" },
        { type: "activity.update", label: "正在整理会话上下文和回答要求" },
        { type: "activity.update", label: "正在分析上下文并生成处理结果" },
        { type: "activity.update", label: "正在调用SQL 查询" },
        { type: "activity.update", label: "SQL 查询执行失败，已记录并调整后续处理" },
        { type: "activity.update", label: "正在检查答案完整性和要求覆盖情况" },
        { type: "activity.update", label: "正在根据检查结果修正答案" },
        { type: "activity.update", label: "正在生成答案" },
        { type: "answer.delta", delta: "第一段答案" },
        { type: "answer.done" },
      ]);
      expect(JSON.stringify(events)).not.toContain("内部推理不应上屏");
    });

    it("streams output deltas for the active turn and finishes without resending content", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          sseResponse([
            { event: "turn.started", data: { type: "turn.started", turnId: "turn-1" } },
            {
              event: "output.delta",
              data: {
                type: "output.delta",
                turnId: "turn-other",
                payload: { delta: "别的轮次" },
              },
            },
            {
              event: "output.delta",
              data: { type: "output.delta", turnId: "turn-1", payload: { delta: "你好" } },
            },
            {
              event: "output.delta",
              data: { type: "output.delta", turnId: "turn-1", payload: { delta: "，世界" } },
            },
            { event: "turn.completed", data: { type: "turn.completed", turnId: "turn-1" } },
          ]),
        );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) {
        events.push(event);
      }

      expect(events).toEqual([
        { type: "activity.update", label: "正在理解问题并规划处理步骤" },
        { type: "answer.delta", delta: "你好" },
        { type: "answer.delta", delta: "，世界" },
        { type: "answer.done" },
      ]);
      expect(fetchFn).toHaveBeenLastCalledWith(
        "/agent-api/conversations/conv-1/stream?afterSeq=0",
        expect.objectContaining({ headers: { accept: "text/event-stream" } }),
      );
    });

    it("replaces a rejected streamed draft instead of appending the revised answer", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          sseResponse([
            {
              event: "output.started",
              data: {
                type: "output.started",
                turnId: "turn-1",
                payload: { mode: "append" },
              },
            },
            {
              event: "output.delta",
              data: { type: "output.delta", turnId: "turn-1", payload: { outputSeq: "1", delta: "旧草稿" } },
            },
            {
              event: "output.started",
              data: {
                type: "output.started",
                turnId: "turn-1",
                payload: { mode: "replace" },
              },
            },
            {
              event: "output.delta",
              data: { type: "output.delta", turnId: "turn-1", payload: { outputSeq: "1", delta: "新答案" } },
            },
            { event: "turn.completed", data: { type: "turn.completed", turnId: "turn-1" } },
          ]),
        );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });
      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) events.push(event);

      expect(events).toEqual([
        { type: "activity.update", label: "正在生成答案" },
        { type: "answer.delta", delta: "旧草稿" },
        { type: "answer.reset" },
        { type: "activity.update", label: "正在根据检查结果重新生成答案" },
        { type: "answer.delta", delta: "新答案" },
        { type: "answer.done" },
      ]);
    });

    it("surfaces context compaction as a persistent notice for the active turn", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          sseResponse([
            {
              event: "turn.started",
              data: { type: "turn.started", turnId: "turn-1" },
            },
            {
              event: "context.compaction",
              data: {
                type: "context.compaction",
                turnId: "turn-1",
                payload: {
                  watermark: "compact",
                  initialPressureRatio: 0.86,
                  pressureRatio: 0.62,
                  compactedMessageCount: 4,
                  compactedGroupCount: 1,
                  summaryPreview: "内部摘要细节不应上屏",
                },
              },
            },
            {
              event: "context.compaction",
              data: {
                type: "context.compaction",
                turnId: "turn-other",
                payload: { watermark: "compact" },
              },
            },
            {
              event: "task.reflexion",
              data: {
                type: "task.reflexion",
                turnId: "turn-1",
                payload: {
                  phase: "retry",
                  attemptIndex: 1,
                  nextAttemptIndex: 2,
                  evaluationStatus: "failure",
                  reflectionPersisted: true,
                },
              },
            },
            {
              event: "output.delta",
              data: { type: "output.delta", turnId: "turn-1", payload: { delta: "你好" } },
            },
            { event: "turn.completed", data: { type: "turn.completed", turnId: "turn-1" } },
          ]),
        );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) {
        events.push(event);
      }

      expect(events).toEqual([
        { type: "activity.update", label: "正在理解问题并规划处理步骤" },
        {
          type: "notice.add",
          label: "已自动压缩上下文：占用 86% → 62%（4 条早期消息并入 1 组摘要）",
        },
        {
          type: "notice.add",
          label: "首次执行未通过检查，已保存修正经验，正在重新执行并再次验证",
        },
        { type: "answer.delta", delta: "你好" },
        { type: "answer.done" },
      ]);
      expect(JSON.stringify(events)).not.toContain("内部摘要细节不应上屏");
    });

    it("resumes after a disconnect from the last event sequence without duplicating deltas", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          sseResponse([
            { event: "turn.started", data: { type: "turn.started", turnId: "turn-1", eventSeq: "1" } },
            {
              event: "output.delta",
              data: {
                type: "output.delta",
                turnId: "turn-1",
                eventSeq: "2",
                payload: { outputSeq: "1", delta: "你好" },
              },
            },
            // 连接在此中断（响应体结束），未收到后续事件。
          ]),
        )
        .mockResolvedValueOnce(
          sseResponse([
            {
              event: "output.delta",
              data: {
                type: "output.delta",
                turnId: "turn-1",
                eventSeq: "3",
                payload: { outputSeq: "2", delta: "，世界" },
              },
            },
            { event: "turn.completed", data: { type: "turn.completed", turnId: "turn-1", eventSeq: "4" } },
          ]),
        );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
        resumeDelayMs: 1,
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) {
        events.push(event);
      }

      expect(events).toEqual([
        { type: "activity.update", label: "正在理解问题并规划处理步骤" },
        { type: "answer.delta", delta: "你好" },
        { type: "answer.delta", delta: "，世界" },
        { type: "answer.done" },
      ]);
      expect(fetchFn).toHaveBeenLastCalledWith(
        "/agent-api/conversations/conv-1/stream?afterSeq=2",
        expect.objectContaining({ headers: { accept: "text/event-stream" } }),
      );
    });

    it("reports a disconnect and cancels the turn only after resume attempts are exhausted", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          sseResponse([
            { event: "turn.started", data: { type: "turn.started", turnId: "turn-1", eventSeq: "1" } },
          ]),
        )
        .mockRejectedValue(new Error("network down"));
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
        resumeDelayMs: 1,
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) {
        events.push(event);
      }

      expect(events).toEqual([
        { type: "activity.update", label: "正在理解问题并规划处理步骤" },
        {
          type: "run.disconnected",
          warning: "连接已断开，服务端任务可能仍在运行",
        },
      ]);
      expect(fetchFn).toHaveBeenLastCalledWith(
        "/agent-api/conversations/conv-1/turns/turn-1/cancel",
        expect.objectContaining({ method: "POST" }),
      );
    });

    it("falls back to the committed message when no deltas were streamed", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          sseResponse([
            {
              event: "message.created",
              data: {
                type: "message.created",
                turnId: "turn-1",
                payload: {
                  message: {
                    role: "assistant",
                    content: { kind: "text", text: "完整答案" },
                  },
                },
              },
            },
            { event: "turn.completed", data: { type: "turn.completed", turnId: "turn-1" } },
          ]),
        );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) {
        events.push(event);
      }

      expect(events).toEqual([{ type: "answer.done", content: "完整答案" }]);
    });

    it("uses the committed answer when streamed deltas contain only whitespace", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          sseResponse([
            {
              event: "output.delta",
              data: {
                type: "output.delta",
                turnId: "turn-1",
                payload: { outputSeq: "1", delta: "\n\n" },
              },
            },
            {
              event: "output.failed",
              data: {
                type: "output.failed",
                turnId: "turn-1",
                payload: { errorCode: "PUBLIC_EMPTY_ANSWER" },
              },
            },
            {
              event: "message.created",
              data: {
                type: "message.created",
                turnId: "turn-1",
                payload: {
                  message: {
                    role: "assistant",
                    content: { kind: "text", text: "回退后的完整答案" },
                  },
                },
              },
            },
            { event: "turn.completed", data: { type: "turn.completed", turnId: "turn-1" } },
          ]),
        );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) {
        events.push(event);
      }

      expect(events).toEqual([
        { type: "answer.delta", delta: "\n\n" },
        { type: "answer.done", content: "回退后的完整答案" },
      ]);
    });

    it("replaces partial streamed content with the committed fallback answer", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(
          sseResponse([
            {
              event: "output.delta",
              data: {
                type: "output.delta",
                turnId: "turn-1",
                payload: { outputSeq: "1", delta: "只生成了一半" },
              },
            },
            {
              event: "message.created",
              data: {
                type: "message.created",
                turnId: "turn-1",
                payload: {
                  message: {
                    role: "assistant",
                    content: { kind: "text", text: "流式失败后备妥的完整答案" },
                  },
                },
              },
            },
            { event: "turn.completed", data: { type: "turn.completed", turnId: "turn-1" } },
          ]),
        );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });

      const events: ChatStreamEvent[] = [];
      for await (const event of transport.streamRun("task-1")) {
        events.push(event);
      }

      expect(events).toEqual([
        { type: "answer.delta", delta: "只生成了一半" },
        { type: "answer.done", content: "流式失败后备妥的完整答案" },
      ]);
    });

    it("cancels the active conversation turn on abort", async () => {
      const fetchFn = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(
          jsonResponse({
            taskId: "task-1",
            conversationId: "conv-1",
            turnId: "turn-1",
            status: "running",
          }),
        )
        .mockResolvedValueOnce(jsonResponse({ ok: true }));
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await transport.createRun({
        mode: "daily",
        content: "分析风险",
        selection: emptySelection,
      });
      await transport.abortRun("task-1");

      expect(fetchFn).toHaveBeenLastCalledWith(
        "/agent-api/conversations/conv-1/turns/turn-1/cancel",
        expect.objectContaining({ method: "POST", body: "{}" }),
      );
    });
  });

  describe("sessions", () => {
    const snapshotConversation = {
      conversationId: "10000000-0000-4000-8000-000000000001",
      scenarioId: "daily",
      agentKey: "agent-loop",
      title: "风险分析",
      status: "open",
      archivedAt: null,
      version: 1,
      lastEventSeq: "2",
      lastTurnIndex: "1",
      createdAt: "2026-12-10T01:00:00.000Z",
      updatedAt: "2026-12-10T02:00:00.000Z",
    };
    const snapshotMessage = {
      messageId: "40000000-0000-4000-8000-000000000004",
      conversationId: "10000000-0000-4000-8000-000000000001",
      turnId: "20000000-0000-4000-8000-000000000002",
      ordinal: "2",
      role: "assistant",
      content: { kind: "text", text: "历史回答" },
      revision: 1,
      status: "committed",
      artifactRefs: [],
      capabilitySelection: null,
      createdAt: "2026-12-10T02:00:00.000Z",
    };

    function sessionsOf(transport: ChatTransport): ChatSessionTransport {
      if (!transport.sessions) throw new Error("transport 缺少 sessions 能力");
      return transport.sessions;
    }

    it("lists persisted daily conversations as session summaries", async () => {
      const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({ conversations: [snapshotConversation], nextCursor: null }),
      );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await expect(sessionsOf(transport).listSessions()).resolves.toEqual([
        {
          id: "10000000-0000-4000-8000-000000000001",
          title: "风险分析",
          updatedAt: Date.parse("2026-12-10T02:00:00.000Z"),
          isPinned: false,
        },
      ]);
      expect(fetchFn).toHaveBeenCalledWith(
        "/agent-api/conversations?limit=100&archived=exclude&scenarioId=daily&agentKey=agent-loop",
        expect.objectContaining({ method: "GET" }),
      );
    });

    it("loads a conversation snapshot into chat messages", async () => {
      const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
        jsonResponse({
          conversation: snapshotConversation,
          activeTurn: null,
          partialOutput: null,
          messages: [
            {
              ...snapshotMessage,
              messageId: "30000000-0000-4000-8000-000000000003",
              ordinal: "1",
              role: "user",
              content: { kind: "text", text: "历史问题" },
              createdAt: "2026-12-10T01:30:00.000Z",
            },
            snapshotMessage,
          ],
          nextCursor: null,
          lastEventSeq: "2",
        }),
      ).mockResolvedValueOnce(jsonResponse({
        events: [{
          type: "task.reflexion",
          turnId: snapshotMessage.turnId,
          payload: {
            phase: "retry",
            attemptIndex: 1,
            nextAttemptIndex: 2,
            evaluationStatus: "failure",
            reflectionPersisted: true,
          },
        }],
        nextAfterSeq: "3",
        lastEventSeq: "3",
        hasMore: false,
      }));
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      const loaded = await sessionsOf(transport).loadSession(
        "10000000-0000-4000-8000-000000000001",
      );

      expect(loaded.session).toEqual({
        id: "10000000-0000-4000-8000-000000000001",
        title: "风险分析",
        updatedAt: Date.parse("2026-12-10T02:00:00.000Z"),
        isPinned: false,
      });
      expect(loaded.messages).toEqual([
        expect.objectContaining({
          id: "30000000-0000-4000-8000-000000000003",
          role: "user",
          content: "历史问题",
          createdAt: Date.parse("2026-12-10T01:30:00.000Z"),
        }),
        expect.objectContaining({
          id: "40000000-0000-4000-8000-000000000004",
          role: "assistant",
          content: "历史回答",
          createdAt: Date.parse("2026-12-10T02:00:00.000Z"),
        }),
      ]);
      expect(loaded.noticesByMessageId).toEqual({
        [snapshotMessage.messageId]: ["首次执行未通过检查，已保存修正经验，正在重新执行并再次验证"],
      });
      expect(fetchFn).toHaveBeenCalledWith(
        "/agent-api/conversations/10000000-0000-4000-8000-000000000001/snapshot?limit=100",
        expect.objectContaining({ method: "GET" }),
      );
    });

    it("maps a missing conversation to SessionNotFoundError", async () => {
      const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(
        jsonResponse({ error: { code: "NOT_FOUND", message: "missing", requestId: "50000000-0000-4000-8000-000000000005" } }, 404),
      );
      const transport = createProjectsNewTransport({
        apiBaseUrl: "/agent-api",
        fetchFn,
        eventSourceFactory: () => new FakeEventSource(),
      });

      await expect(
        sessionsOf(transport).loadSession("10000000-0000-4000-8000-000000000009"),
      ).rejects.toBeInstanceOf(SessionNotFoundError);
    });
  });
});
