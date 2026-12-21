import type { ChatStreamEvent } from "../contracts/events";
import type { ChatMessage, CreateChatRunInput } from "../contracts/chat";
import {
  SessionNotFoundError,
  type ChatSessionSummary,
  type LoadedChatSession,
} from "../contracts/session";
import type { ChatTransport } from "../contracts/transport";
import {
  eventSourceStream,
  type EventSourceFactory,
} from "./event-source-stream";
import {
  asRecord,
  readString,
  type ProjectsNewEvent,
} from "./projects-new-contract";
import { parseFetchSse } from "./fetch-sse-stream";
import {
  ConversationListSchema,
  ConversationSnapshotSchema,
} from "./daily-session-contract";
import { adaptDailySessionMessage } from "../session/daily-session-adapter";

interface ProjectsNewTransportOptions {
  apiBaseUrl: string;
  fetchFn?: typeof fetch;
  onAuthRequired?: () => void;
  eventSourceFactory?: EventSourceFactory;
  idFactory?: () => string;
  watchdogIdleMs?: number;
  /** 断线重连退避基数（毫秒），测试可调小。 */
  resumeDelayMs?: number;
}

const DEFAULT_WATCHDOG_IDLE_MS = 30_000;
const DEFAULT_RESUME_DELAY_MS = 300;
const MAX_RESUME_ATTEMPTS = 3;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hasSelections(input: CreateChatRunInput): boolean {
  return (
    input.selection.knowledgeBaseIds.length > 0 ||
    input.selection.skillIds.length > 0 ||
    input.selection.mcpServerIds.length > 0
  );
}

function displayName(event: ProjectsNewEvent): string {
  return (
    readString(event, "displayName") ??
    readString(event, "toolName") ??
    "工具"
  );
}

function readNumber(
  event: ProjectsNewEvent,
  key: string,
): number | undefined {
  const value = event[key];
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function toPercent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`;
}

function formatLoopGuardNotice(event: ProjectsNewEvent): string {
  const layer = readString(event, "layer") ?? "L4";
  const reason = readString(event, "reason");
  const action = readString(event, "action");
  const toolName = readString(event, "toolName");
  const tool = toolName ? ` ${toolName}` : "";
  const count = readNumber(event, "count");
  const prefix = `已触发打转守卫（${layer}）`;
  switch (reason) {
    case "exact_duplicate":
      return `${prefix}：${toolName ?? "工具"}重复调用，已复用已有结果`;
    case "near_duplicate_no_progress":
      return `${prefix}：${toolName ?? "工具"}多次查询同一目标且无新增信息，已阻止重复调用`;
    case "tool_failure_streak":
      return `${prefix}：${toolName ?? "工具"}连续失败${count !== undefined ? ` ${count} 次` : ""}，已停止重试`;
    case "empty_response":
      return action === "retry"
        ? `${prefix}：模型返回空响应，正在进行有限补试`
        : `${prefix}：模型连续返回空响应，已停止补试并收敛`;
    case "repeated_text":
      return `${prefix}：检测到连续重复输出，已停止工具调用并转入总结`;
    case "truncation_streak":
      return `${prefix}：检测到连续截断输出，已停止工具调用并转入总结`;
    case "no_progress":
      return `${prefix}：连续${count !== undefined ? ` ${count} 轮` : ""}无新增信息，已强制转入总结`;
    case "convergence_tool_blocked":
      return `${prefix}：任务正在收敛，已阻止${tool}继续调用`;
    case "wall_clock":
      return `${prefix}：任务已达到时间预算，已阻止${tool}继续调用`;
    default:
      return `${prefix}：已采取${action === "retry" ? "有限补试" : "收敛"}措施`;
  }
}

export function mapProjectsNewEvent(event: ProjectsNewEvent): ChatStreamEvent[] {
  const type = readString(event, "type");
  switch (type) {
    case "connected": {
      const runId = readString(event, "taskId");
      return runId
        ? [
            { type: "run.connected", runId },
            { type: "activity.update", label: "正在理解问题并规划处理步骤" },
          ]
        : [];
    }
    case "agent_turn":
      return [{ type: "activity.update", label: "正在理解问题并规划处理步骤" }];
    case "model_request":
      return [{ type: "activity.update", label: "正在分析上下文并生成处理结果" }];
    case "memory_recall":
      return [{ type: "activity.update", label: "正在读取会话记忆" }];
    case "context_load": {
      const name = readString(event, "displayName") ?? "上下文";
      const phase = readString(event, "phase");
      return [
        {
          type: "activity.update",
          label: phase === "complete" ? `已读取${name}` : `正在读取${name}`,
        },
      ];
    }
    case "tool_call":
    case "tool_progress":
      return [
        { type: "activity.update", label: `正在调用${displayName(event)}` },
      ];
    case "tool_observation":
      return [
        { type: "activity.update", label: `已完成${displayName(event)}` },
      ];
    case "context_compaction": {
      // Backend context governance compressed early conversation messages.
      // Surface only safe aggregates — never the summaryPreview internals.
      const initial = readNumber(event, "initialPressureRatio");
      const current = readNumber(event, "pressureRatio");
      const messages = readNumber(event, "compactedMessageCount");
      const groups = readNumber(event, "compactedGroupCount");
      const prefix =
        readString(event, "watermark") === "emergency"
          ? "已紧急压缩上下文"
          : "已自动压缩上下文";
      const ratios =
        initial !== undefined && current !== undefined
          ? `：占用 ${toPercent(initial)} → ${toPercent(current)}`
          : "";
      const counts =
        messages !== undefined
          ? `（${messages} 条早期消息并入${groups !== undefined ? ` ${groups} 组` : ""}摘要）`
          : "";
      // Persistent notice, not a transient activity label: compaction info
      // must stay visible after the run completes instead of being
      // overwritten by the next activity update.
      return [{ type: "notice.add", label: `${prefix}${ratios}${counts}` }];
    }
    case "loop_guard":
      return [{ type: "notice.add", label: formatLoopGuardNotice(event) }];
    case "task_reflexion": {
      if (readString(event, "phase") !== "retry") return [];
      const label = event.reflectionPersisted === true
        ? "首次执行未通过检查，已保存修正经验，正在重新执行并再次验证"
        : "首次执行未通过检查，正在根据真实错误重新执行并再次验证";
      return [{ type: "notice.add", label }];
    }
    case "loop_stop": {
      const result = asRecord(event.result);
      const finalAnswer = readString(result, "finalAnswer");
      const stoppedBy = readString(result, "stoppedBy");
      if (stoppedBy === "aborted") {
        return [{ type: "run.stopped", reason: "生成已停止" }];
      }
      if (stoppedBy === "model_error") {
        return [{ type: "run.failed", message: "任务执行失败，请稍后重试" }];
      }
      if (!finalAnswer?.trim()) {
        return [
          { type: "run.failed", message: "任务未返回可显示内容，请重试" },
        ];
      }
      return [{ type: "answer.done", content: finalAnswer }];
    }
    default:
      return [];
  }
}

interface ConversationRun {
  conversationId: string;
  turnId: string;
}

function isTerminalEvent(event: ChatStreamEvent): boolean {
  return (
    event.type === "answer.done" ||
    event.type === "run.stopped" ||
    event.type === "run.failed"
  );
}

function readCommittedAnswer(event: Record<string, unknown>): string | undefined {
  if (readString(event, "type") !== "message.created") return undefined;
  const message = asRecord(asRecord(event.payload).message);
  if (readString(message, "role") !== "assistant") return undefined;
  const content = asRecord(message.content);
  return readString(content, "kind") === "text"
    ? readString(content, "text")
    : undefined;
}

const conversationToolNames: Record<string, string> = {
  SqlQuery: "SQL 查询",
  SqlQuerySchema: "数据库结构查询",
  MysqlQuery: "MySQL 查询",
  MysqlQuerySchema: "MySQL 结构查询",
  WebSearch: "网络搜索",
  WebFetch: "网页读取",
  Read: "文件读取",
  Glob: "文件查找",
  Grep: "内容检索",
  Skill: "技能",
  ReadConversationResult: "会话结果读取",
};

function agentProgressLabel(phase: string | undefined): string | undefined {
  switch (phase) {
    case "request_understanding":
      return "正在理解问题并规划处理步骤";
    case "context_preparation":
      return "正在整理会话上下文和回答要求";
    case "model_processing":
      return "正在分析上下文并生成处理结果";
    case "answer_review":
      return "正在检查答案完整性和要求覆盖情况";
    case "answer_revision":
      return "正在根据检查结果修正答案";
    default:
      return undefined;
  }
}

function mapConversationActivity(
  event: Record<string, unknown>,
): ChatStreamEvent | undefined {
  const type = readString(event, "type");
  const payload = asRecord(event.payload);
  const rawToolName = readString(payload, "toolName") ?? "工具";
  const toolName = conversationToolNames[rawToolName] ?? rawToolName;
  switch (type) {
    case "turn.started":
      return { type: "activity.update", label: "正在理解问题并规划处理步骤" };
    case "turn.cancelling":
      return { type: "activity.update", label: "正在停止任务" };
    case "agent.progress": {
      const label = agentProgressLabel(readString(payload, "phase"));
      return label ? { type: "activity.update", label } : undefined;
    }
    case "tool.started":
      return { type: "activity.update", label: `正在调用${toolName}` };
    case "tool.progress": {
      const completed = readNumber(payload, "completedCount");
      const total = readNumber(payload, "totalCount");
      return {
        type: "activity.update",
        label: completed !== undefined && total !== undefined
          ? `正在处理${toolName}：已完成 ${completed}/${total}`
          : `正在处理${toolName}`,
      };
    }
    case "tool.completed":
      return {
        type: "activity.update",
        label: readString(payload, "status") === "failed"
          ? `${toolName}执行失败，已记录并调整后续处理`
          : `已完成${toolName}`,
      };
    case "output.started":
      return {
        type: "activity.update",
        label: readString(payload, "mode") === "replace"
          ? "正在根据检查结果重新生成答案"
          : "正在生成答案",
      };
    default:
      return undefined;
  }
}

export function createProjectsNewTransport(
  options: ProjectsNewTransportOptions,
): ChatTransport {
  const fetchFn: typeof fetch = async (input, init) => {
    const response = await (options.fetchFn ?? fetch)(input, init);
    if (response.status === 401 && !init?.signal?.aborted) options.onAuthRequired?.();
    return response;
  };
  const eventSourceFactory =
    options.eventSourceFactory ?? ((url: string) => new EventSource(url));
  const idFactory = options.idFactory ?? (() => crypto.randomUUID());
  const sessionId = idFactory();
  const apiBaseUrl = options.apiBaseUrl.replace(/\/+$/, "");
  const watchdogIdleMs = options.watchdogIdleMs ?? DEFAULT_WATCHDOG_IDLE_MS;
  const resumeDelayMs = options.resumeDelayMs ?? DEFAULT_RESUME_DELAY_MS;
  const conversationRuns = new Map<string, ConversationRun>();

  // 看门狗：SSE 静默超时后主动轮询任务状态，把已完成/已失败的结果捞回来。
  // 返回 undefined 表示任务仍在运行或查询失败——继续在原流上等待。
  async function pollTerminalTask(
    runId: string,
  ): Promise<ChatStreamEvent | undefined> {
    let body: Record<string, unknown>;
    try {
      const response = await fetchFn(
        `${apiBaseUrl}/tasks/${encodeURIComponent(runId)}`,
        { method: "GET" },
      );
      if (!response.ok) return undefined;
      body = asRecord(await response.json());
    } catch {
      return undefined;
    }
    const status = readString(body, "status");
    const result = asRecord(body.result);
    const stoppedBy = readString(result, "stoppedBy");
    if (status === "completed") {
      const finalAnswer = readString(result, "finalAnswer");
      return finalAnswer?.trim()
        ? { type: "answer.done", content: finalAnswer }
        : { type: "run.failed", message: "任务未返回可显示内容，请重试" };
    }
    if (status === "failed") {
      return stoppedBy === "aborted"
        ? { type: "run.stopped", reason: "生成已停止" }
        : { type: "run.failed", message: "任务执行失败，请稍后重试" };
    }
    return undefined;
  }

  async function abortRun(runId: string): Promise<void> {
    const controller = new AbortController();
    const conversationRun = conversationRuns.get(runId);
    const url = conversationRun
      ? `${apiBaseUrl}/conversations/${encodeURIComponent(conversationRun.conversationId)}/turns/${encodeURIComponent(conversationRun.turnId)}/cancel`
      : `${apiBaseUrl}/tasks/${encodeURIComponent(runId)}/abort`;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const fetchRequest = fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: conversationRun ? "{}" : undefined,
      signal: controller.signal,
    });
    const response = await Promise.race([
      fetchRequest,
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, 2_000);
      }),
    ]).finally(() => {
      if (timeout) clearTimeout(timeout);
    });
    if (!response) return;
    if (!response.ok) throw new Error(`停止任务失败: HTTP ${response.status}`);
  }

  async function* streamConversationRun(
    runId: string,
    conversationRun: ConversationRun,
    signal?: AbortSignal,
  ): AsyncIterable<ChatStreamEvent> {
    const controller = new AbortController();
    const abortStream = () => controller.abort(signal?.reason);
    if (signal?.aborted) abortStream();
    signal?.addEventListener("abort", abortStream, { once: true });
    let committedAnswer: string | undefined;
    let streamedAnswer = false;
    let lastSeq = "0";
    let resumeAttempts = 0;

    // 断线恢复：连接中断后按已确认的事件序号续传。服务端按游标无空洞重放，
    // 已渲染的增量不会重复；连续重连失败才降级为断开提示（保留原有 abort 语义）。
    try {
      for (;;) {
      let disconnected = false;
      try {
        const response = await fetchFn(
          `${apiBaseUrl}/conversations/${encodeURIComponent(conversationRun.conversationId)}/stream?afterSeq=${lastSeq}`,
          {
            headers: { accept: "text/event-stream" },
            signal: controller.signal,
          },
        );
        if (response.status === 401) return;
        if (!response.ok) {
          throw new Error(`连接会话事件流失败: HTTP ${response.status}`);
        }
        const iterator = parseFetchSse(response, controller.signal)[Symbol.asyncIterator]();
        try {
          let pending: ReturnType<typeof iterator.next> | undefined;
          while (true) {
            pending ??= iterator.next();
            const race = await Promise.race([
              pending.then((result) => ({ kind: "item" as const, result })),
              delay(watchdogIdleMs).then(() => ({ kind: "expired" as const })),
            ]);
            if (race.kind === "expired") {
              const terminal = await pollTerminalTask(runId);
              if (terminal) {
                yield terminal;
                return;
              }
              continue;
            }
            pending = undefined;
            const next = race.result;
            if (next.done) {
              disconnected = true;
              break;
            }
            const payload = asRecord(next.value.data);
            const eventSeq = readString(payload, "eventSeq");
            if (eventSeq) lastSeq = eventSeq;
            if (readString(payload, "turnId") !== conversationRun.turnId) continue;

            const answer = readCommittedAnswer(payload);
            if (answer !== undefined) committedAnswer = answer;

            const type = readString(payload, "type");
            if (type === "output.started" && readString(asRecord(payload.payload), "mode") === "replace") {
              // Reflexion rejected the previous candidate. Reset both the visible
              // draft and its completion bookkeeping before accepting new deltas.
              streamedAnswer = false;
              committedAnswer = undefined;
              yield { type: "answer.reset" };
            }
            if (type === "output.delta") {
              const delta = readString(asRecord(payload.payload), "delta");
              if (delta) {
                // 空白增量不代表已有可见答案；若后续流式失败并回退为
                // message.created，完成事件必须提交回退后的完整正文。
                if (delta.trim()) streamedAnswer = true;
                yield { type: "answer.delta", delta };
              }
              continue;
            }
            if (type === "context.compaction" || type === "loop.guard" || type === "task.reflexion") {
              // 与旧链路同一口径的持久提示，任务完成后仍可见。
              const noticeType = type === "context.compaction" ? "context_compaction"
                : type === "loop.guard" ? "loop_guard" : "task_reflexion";
              for (const event of mapProjectsNewEvent({
                type: noticeType,
                ...asRecord(payload.payload),
              })) {
                yield event;
              }
              continue;
            }
            if (type === "turn.completed") {
              // message.created 是服务端最终提交的权威正文。流式中途失败并回退时，
              // 必须用它替换已展示的半截内容；正常流式完成时它与增量拼接结果一致。
              if (committedAnswer?.trim()) {
                yield { type: "answer.done", content: committedAnswer };
              } else if (streamedAnswer) {
                yield { type: "answer.done" };
              } else {
                yield { type: "run.failed", message: "任务未返回可显示内容，请重试" };
              }
              return;
            }
            if (type === "turn.failed") {
              yield { type: "run.failed", message: "任务执行失败，请稍后重试" };
              return;
            }
            if (type === "turn.interrupted") {
              yield { type: "run.stopped", reason: "生成已停止" };
              return;
            }

            const activity = mapConversationActivity(payload);
            if (activity) yield activity;
          }
        } finally {
          await iterator.return?.();
        }
      } catch {
        if (controller.signal.aborted) return;
        disconnected = true;
      }
      if (!disconnected || controller.signal.aborted) return;
      resumeAttempts += 1;
      if (resumeAttempts > MAX_RESUME_ATTEMPTS) {
        void abortRun(runId).catch(() => undefined);
        yield {
          type: "run.disconnected",
          warning: "连接已断开，服务端任务可能仍在运行",
        };
        return;
      }
      await delay(resumeDelayMs * resumeAttempts);
      }
    } finally {
      signal?.removeEventListener("abort", abortStream);
      controller.abort();
    }
  }

  async function listSessions(signal?: AbortSignal): Promise<ChatSessionSummary[]> {
    const search = new URLSearchParams({
      limit: "100",
      archived: "exclude",
      scenarioId: "daily",
      agentKey: "agent-loop",
    });
    const response = await fetchFn(`${apiBaseUrl}/conversations?${search.toString()}`, {
      method: "GET",
      headers: { accept: "application/json" },
      signal,
    });
    if (!response.ok) throw new Error(`读取会话列表失败: HTTP ${response.status}`);
    const list = ConversationListSchema.parse(await response.json());
    return list.conversations.map((conversation) => ({
      id: conversation.conversationId,
      title: conversation.title.trim() || "未命名会话",
      updatedAt: Date.parse(conversation.updatedAt),
      isPinned: false,
    }));
  }

  async function loadSession(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<LoadedChatSession> {
    const response = await fetchFn(
      `${apiBaseUrl}/conversations/${encodeURIComponent(sessionId)}/snapshot?limit=100`,
      {
        method: "GET",
        headers: { accept: "application/json" },
        signal,
      },
    );
    if (response.status === 404) throw new SessionNotFoundError(sessionId);
    if (response.status === 401) throw new Error("登录状态已失效，请重新登录");
    if (!response.ok) throw new Error(`读取会话失败: HTTP ${response.status}`);
    const snapshot = ConversationSnapshotSchema.parse(await response.json());
    const noticesByMessageId: Record<string, string[]> = {};

    // 历史压缩提示走既有持久事件接口恢复，不改消息正文或快照契约。
    // 提示属于增强信息：旧部署没有事件接口或事件读取失败时，仍正常打开会话。
    try {
      const assistantByTurn = new Map<string, string>();
      for (const message of snapshot.messages) {
        if (message.role === "assistant") {
          assistantByTurn.set(message.turnId, message.messageId);
        }
      }

      let afterSeq = "0";
      for (;;) {
        const query = new URLSearchParams({ afterSeq, limit: "200" });
        const eventResponse = await fetchFn(
          `${apiBaseUrl}/conversations/${encodeURIComponent(sessionId)}/events?${query.toString()}`,
          {
            method: "GET",
            headers: { accept: "application/json" },
            signal,
          },
        );
        if (!eventResponse.ok) break;
        const page = asRecord(await eventResponse.json());
        const events = Array.isArray(page.events) ? page.events : [];
        const nextAfterSeq = readString(page, "nextAfterSeq");
        if (!nextAfterSeq) break;

        for (const rawEvent of events) {
          const event = asRecord(rawEvent);
          const eventType = readString(event, "type");
          if (eventType !== "context.compaction" && eventType !== "loop.guard" && eventType !== "task.reflexion") continue;
          const turnId = readString(event, "turnId");
          const messageId = turnId ? assistantByTurn.get(turnId) : undefined;
          if (!messageId) continue;
          const noticeType = eventType === "context.compaction" ? "context_compaction"
            : eventType === "loop.guard" ? "loop_guard" : "task_reflexion";
          const [notice] = mapProjectsNewEvent({
            type: noticeType,
            ...asRecord(event.payload),
          });
          if (notice?.type === "notice.add") {
            (noticesByMessageId[messageId] ??= []).push(notice.label);
          }
        }

        if (page.hasMore !== true || nextAfterSeq === afterSeq) break;
        afterSeq = nextAfterSeq;
      }
    } catch {
      // 历史消息已经通过快照成功加载，提示恢复失败不应升级为会话加载失败。
    }

    return {
      session: {
        id: snapshot.conversation.conversationId,
        title: snapshot.conversation.title.trim() || "未命名会话",
        updatedAt: Date.parse(snapshot.conversation.updatedAt),
        isPinned: false,
      },
      // 快照只含最近 100 条；更早消息暂不在聊天页回溯。
      messages: snapshot.messages.map(
        (message): ChatMessage => adaptDailySessionMessage(message),
      ),
      noticesByMessageId,
    };
  }

  return {
    kind: "projects-new",
    capabilities: { selections: false, answerDeltas: true, resume: true },
    sessions: { listSessions, loadSession },
    async createRun(input, signal) {
      if (hasSelections(input)) {
        throw new Error("当前后端尚未接入所选能力");
      }
      if (input.mode === "work") {
        throw new Error("工作场景 Loop 尚未接入");
      }

      const response = await fetchFn(`${apiBaseUrl}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          query: input.content,
          scenarioId: "daily",
          userId: "agent-hub-web",
          sessionId,
          ...(input.sessionId ? { conversationId: input.sessionId } : {}),
          clientRequestId: idFactory(),
        }),
        signal,
      });
      if (!response.ok) throw new Error(`创建任务失败: HTTP ${response.status}`);
      const payload = asRecord(await response.json());
      const runId = readString(payload, "taskId");
      if (!runId) throw new Error("创建任务失败: 响应缺少 taskId");
      const conversationId = readString(payload, "conversationId");
      const turnId = readString(payload, "turnId");
      if (conversationId && turnId) {
        conversationRuns.set(runId, { conversationId, turnId });
        return { runId, sessionId: conversationId };
      }
      // Compatibility with deployments that still use the legacy task pipeline.
      return { runId };
    },
    async *streamRun(runId, signal) {
      const conversationRun = conversationRuns.get(runId);
      if (conversationRun) {
        yield* streamConversationRun(runId, conversationRun, signal);
        return;
      }

      const url = `${apiBaseUrl}/tasks/${encodeURIComponent(runId)}/stream`;
      const iterator = eventSourceStream(
        url,
        eventSourceFactory,
        signal,
      )[Symbol.asyncIterator]();
      try {
        // 同一个 pending next() 跨多次竞速复用：看门狗超时不消费迭代器，
        // 避免每次超时都遗留一个排队的 next() 把后续事件吃掉。
        let pending: ReturnType<typeof iterator.next> | undefined;
        while (true) {
          pending ??= iterator.next();
          const race = await Promise.race([
            pending.then((result) => ({ kind: "item" as const, result })),
            delay(watchdogIdleMs).then(() => ({ kind: "expired" as const })),
          ]);
          if (race.kind === "expired") {
            const terminal = await pollTerminalTask(runId);
            if (terminal) {
              yield terminal;
              return;
            }
            continue;
          }
          pending = undefined;
          const next = race.result;
          if (next.done) return;
          const item = next.value;
          if (item.type === "error") {
            void abortRun(runId).catch(() => undefined);
            yield {
              type: "run.disconnected",
              warning: "连接已断开，服务端任务可能仍在运行",
            };
            return;
          }

          try {
            const payload = asRecord(JSON.parse(item.data));
            for (const event of mapProjectsNewEvent(payload)) {
              yield event;
              if (isTerminalEvent(event)) {
                return;
              }
            }
          } catch {
            // Ignore malformed third-party events; the connection may still recover.
          }
        }
      } finally {
        await iterator.return?.();
      }
    },
    abortRun,
  };
}
