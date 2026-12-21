import { agentProgressLabel, conversationNotice } from "../transports/conversation-activity";
import type {
  AcceptedConversationTurn,
  ConversationMessage,
  ConversationMetadata,
  ConversationPublicEvent,
  ConversationSnapshot,
} from "@/features/chat/transports/daily-session-contract";
import type { ChatToolStep } from "@/features/chat/reducer/chat-state";
import { snapshotCapabilitySelection, type CapabilitySelection } from "../capabilities/contracts";

export type DailyConversationStatus =
  | "idle"
  | "loading"
  | "ready"
  | "submitting"
  | "working"
  | "streaming"
  | "cancelling"
  | "completed"
  | "failed"
  | "stopped"
  | "disconnected"
  | "stale"
  | "deleted";

export type DailyTurnStatus = AcceptedConversationTurn["status"];

export interface DailyActiveTurn {
  turnId: string;
  taskId: string;
  turnIndex?: string;
  status: DailyTurnStatus;
  acceptedEventSeq: string;
  errorCode?: string | null;
}

export interface DailyActiveOutput {
  messageId: string;
  turnId: string;
  taskId: string;
  lastOutputSeq: string;
  content: string;
  status: "streaming" | "completed" | "interrupted" | "failed";
}

export interface PendingDailySend {
  capabilitySelection: CapabilitySelection;
  clientRequestId: string;
  content: string;
  screening?: { scope: "incremental" | "rescreen_active"; jobDescriptionVersionId: string };
  status: "submitting" | "unknown" | "accepted" | "blocked" | "failed";
  userMessageId?: string;
  turnId?: string;
  createdAt?: number;
}

export interface DailyConversationState {
  key: string;
  conversation: ConversationMetadata | null;
  messagesById: Readonly<Record<string, ConversationMessage>>;
  activeTurn: DailyActiveTurn | null;
  activeOutput: DailyActiveOutput | null;
  pendingSend: PendingDailySend | null;
  appliedSeq: string;
  snapshotWatermark: string | null;
  nextCursor: string | null;
  status: DailyConversationStatus;
  activity: string | null;
  completedStepCount: number;
  toolProgress: {
    batchId: string;
    phase: string;
    completedCount: number;
    failedCount: number;
    totalCount: number;
  } | null;
  hrRefreshToken: number;
  hasToolActivity: boolean;
  toolSteps: ChatToolStep[];
  turnNotices: Record<string, Record<string, string>>;
  notice: string | null;
}

export type DailyConversationAction =
  | { type: "loading" }
  | { type: "snapshot.install"; snapshot: ConversationSnapshot }
  | {
      type: "conversation.install";
      conversation: ConversationMetadata;
      key?: string;
    }
  | { type: "event.apply"; event: ConversationPublicEvent }
  | { type: "pending.start"; pending: PendingDailySend }
  | {
      type: "pending.status";
      status: PendingDailySend["status"];
      notice?: string | null;
    }
  | { type: "receipt.apply"; receipt: AcceptedConversationTurn }
  | { type: "stream.disconnected" }
  | { type: "stream.reconnecting" }
  | { type: "recovery.stale" }
  | { type: "cancel.requested" }
  | {
      type: "messages.merge";
      messages: ConversationMessage[];
      nextCursor: string | null;
    }
  | { type: "notice.set"; notice: string | null };

export class ConversationSequenceGapError extends Error {
  readonly expectedSeq: string;
  readonly receivedSeq: string;

  constructor(expectedSeq: string, receivedSeq: string) {
    super(`会话事件序号不连续：期望 ${expectedSeq}，收到 ${receivedSeq}`);
    this.name = "ConversationSequenceGapError";
    this.expectedSeq = expectedSeq;
    this.receivedSeq = receivedSeq;
  }
}

export class ConversationOutputProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConversationOutputProtocolError";
  }
}

export function createInitialDailyConversationState(
  key: string,
): DailyConversationState {
  return {
    key,
    conversation: null,
    messagesById: {},
    activeTurn: null,
    activeOutput: null,
    pendingSend: null,
    appliedSeq: "0",
    snapshotWatermark: null,
    nextCursor: null,
    status: "idle",
    activity: null,
    completedStepCount: 0,
    toolProgress: null,
    hrRefreshToken: 0,
    hasToolActivity: false,
    toolSteps: [],
    turnNotices: {},
    notice: null,
  };
}

export function selectDailyConversationMessages(
  state: DailyConversationState,
): ConversationMessage[] {
  return Object.values(state.messagesById).sort((left, right) => {
    const ordinal = compareSequence(left.ordinal, right.ordinal);
    return ordinal === 0 ? left.messageId.localeCompare(right.messageId) : ordinal;
  });
}

export function dailyConversationReducer(
  state: DailyConversationState,
  action: DailyConversationAction,
): DailyConversationState {
  switch (action.type) {
    case "loading":
      return { ...state, status: "loading", notice: null };
    case "snapshot.install":
      return installSnapshot(state, action.snapshot);
    case "conversation.install":
      return {
        ...state,
        key: action.key ?? state.key,
        conversation: action.conversation,
        activeOutput: null,
        hasToolActivity: false,
        toolSteps: [],
        status: "ready",
        appliedSeq: "0",
        snapshotWatermark: action.conversation.lastEventSeq,
      };
    case "pending.start":
      return {
        ...state,
        pendingSend: { ...action.pending, capabilitySelection: snapshotCapabilitySelection(action.pending.capabilitySelection) },
        status: "submitting",
        notice: null,
      };
    case "pending.status":
      return {
        ...state,
        pendingSend: state.pendingSend
          ? { ...state.pendingSend, status: action.status }
          : null,
        status:
          action.status === "submitting"
            ? "submitting"
            : action.status === "accepted"
              ? state.status
              : "ready",
        notice: action.notice === undefined ? state.notice : action.notice,
      };
    case "receipt.apply":
      return applyReceipt(state, action.receipt);
    case "event.apply":
      return applyEvent(state, action.event);
    case "stream.disconnected":
      return {
        ...state,
        status: "disconnected",
        activity: null,
        notice: "连接已中断",
      };
    case "stream.reconnecting":
      return {
        ...state,
        status: statusFromTurn(state.activeTurn?.status),
        hrRefreshToken: state.hrRefreshToken + 1,
        notice: null,
      };
    case "recovery.stale":
      return {
        ...state,
        status: "stale",
        activity: null,
        notice: "历史执行状态待确认",
      };
    case "cancel.requested":
      if (!state.activeTurn) return state;
      if (state.activeTurn.status === "queued") {
        return {
          ...state,
          activeTurn: { ...state.activeTurn, status: "interrupted" },
          status: "stopped",
          activity: null,
          notice: "生成已停止",
        };
      }
      if (state.activeTurn.status === "running") {
        return {
          ...state,
          activeTurn: { ...state.activeTurn, status: "cancelling" },
          status: "cancelling",
          activity: "正在停止…",
        };
      }
      return state;
    case "messages.merge": {
      const messagesById = { ...state.messagesById };
      for (const message of action.messages) {
        if (!messagesById[message.messageId]) {
          messagesById[message.messageId] = message;
        }
      }
      return { ...state, messagesById, nextCursor: action.nextCursor };
    }
    case "notice.set":
      return { ...state, notice: action.notice };
  }
}

function installSnapshot(
  state: DailyConversationState,
  snapshot: ConversationSnapshot,
): DailyConversationState {
  const messagesById: Record<string, ConversationMessage> = {};
  for (const message of snapshot.messages) messagesById[message.messageId] = message;
  // A failed stream may have been superseded by a separately committed answer.
  const draft = snapshot.partialOutput;
  const superseded = draft?.status === "failed" && snapshot.messages.some(
    message => message.role === "assistant" && message.turnId === draft.turnId && message.messageId !== draft.messageId,
  );
  return {
    ...state,
    conversation: snapshot.conversation,
    messagesById,
    activeTurn: snapshot.activeTurn,
    activeOutput: draft && !superseded
      ? {
          messageId: draft.messageId,
          turnId: draft.turnId,
          taskId: draft.taskId,
          lastOutputSeq: draft.lastOutputSeq,
          content: draft.content,
          status: draft.status,
        }
      : null,
    appliedSeq: "0",
    snapshotWatermark: snapshot.lastEventSeq,
    nextCursor: snapshot.nextCursor,
    status: statusFromTurn(snapshot.activeTurn?.status),
    activity: activityFromTurn(snapshot.activeTurn?.status),
    completedStepCount: 0,
    toolProgress: null,
    hrRefreshToken: state.hrRefreshToken + 1,
    hasToolActivity: false,
    toolSteps: [],
    turnNotices: {},
    notice: null,
  };
}

function applyReceipt(
  state: DailyConversationState,
  receipt: AcceptedConversationTurn,
): DailyConversationState {
  const existing = state.activeTurn;
  const isNewTurn = existing?.turnId !== receipt.turnId;
  const pending = bindPending(
    state,
    receipt.userMessageId,
    receipt.turnId,
    "accepted",
  );
  if (
    existing &&
    ((existing.turnId === receipt.turnId &&
      (isTerminal(existing.status) ||
        statusRank(existing.status) > statusRank(receipt.status))) ||
      (existing.turnId !== receipt.turnId &&
        compareSequence(existing.acceptedEventSeq, receipt.acceptedEventSeq) >= 0))
  ) {
    return { ...state, pendingSend: pending };
  }
  const activeTurn: DailyActiveTurn = {
    turnId: receipt.turnId,
    taskId: receipt.taskId,
    ...(existing?.turnId === receipt.turnId && existing.turnIndex
      ? { turnIndex: existing.turnIndex }
      : {}),
    status: receipt.status,
    acceptedEventSeq: receipt.acceptedEventSeq,
    errorCode: null,
  };
  return {
    ...state,
    activeTurn,
    activeOutput: isNewTurn ? null : state.activeOutput,
    pendingSend: pending,
    status: statusFromTurn(receipt.status),
    activity: activityFromTurn(receipt.status),
    completedStepCount: isNewTurn ? 0 : state.completedStepCount,
    hasToolActivity: isNewTurn ? false : state.hasToolActivity,
    toolSteps: isNewTurn ? [] : state.toolSteps,
  };
}

function applyEvent(
  state: DailyConversationState,
  event: ConversationPublicEvent,
): DailyConversationState {
  const order = compareSequence(event.eventSeq, state.appliedSeq);
  if (order <= 0) return state;
  const expected = (BigInt(state.appliedSeq) + BigInt(1)).toString();
  if (event.eventSeq !== expected) {
    throw new ConversationSequenceGapError(expected, event.eventSeq);
  }

  let next: DailyConversationState = { ...state, appliedSeq: event.eventSeq };
  switch (event.type) {
    case "conversation.created":
      return next;
    case "conversation.updated":
      return {
        ...next,
        conversation: next.conversation
          ? {
              ...next.conversation,
              title: event.payload.title,
              version: event.payload.version,
              lastEventSeq: event.eventSeq,
            }
          : null,
      };
    case "conversation.closed":
    case "conversation.reopened":
    case "conversation.archived":
    case "conversation.unarchived":
      return { ...next, conversation: event.payload.conversation };
    case "conversation.deleted":
      return {
        ...next,
        conversation: next.conversation
          ? {
              ...next.conversation,
              status: "deleted",
              version: event.payload.version,
              lastEventSeq: event.eventSeq,
            }
          : null,
        status: "deleted",
        activity: null,
        activeTurn: null,
      };
    case "message.created": {
      const message = event.payload.message;
      let activeOutput = next.activeOutput;
      if (
        message.role === "assistant" &&
        activeOutput &&
        (message.messageId === activeOutput.messageId ||
          message.turnId === activeOutput.turnId)
      ) {
        // A non-streaming fallback has its own message ID and no output.completed.
        // A message using the stream ID must still match the sealed draft exactly.
        const sameDraft = message.messageId === activeOutput.messageId;
        const validFinal = sameDraft
          ? activeOutput.status === "completed" &&
            message.content.kind === "text" && message.content.text === activeOutput.content
          : activeOutput.status === "streaming" || activeOutput.status === "failed";
        if (
          event.messageId !== message.messageId ||
          message.turnId !== activeOutput.turnId ||
          event.turnId !== activeOutput.turnId ||
          event.taskId !== activeOutput.taskId ||
          message.conversationId !== event.conversationId ||
          message.content.kind !== "text" ||
          !validFinal
        ) {
          throw new ConversationOutputProtocolError(
            "最终消息与公开正文草稿不一致",
          );
        }
        activeOutput = null;
      }
      const messagesById = {
        ...next.messagesById,
        [message.messageId]: message,
      };
      const pendingSend =
        message.role === "user"
          ? bindPending(
              { ...next, messagesById },
              message.messageId,
              message.turnId,
              "accepted",
            )
          : next.pendingSend;
      return { ...next, messagesById, pendingSend, activeOutput };
    }
    case "turn.queued":
      next = {
        ...next,
        pendingSend: bindPending(
          next,
          event.payload.userMessageId,
          event.payload.turn.turnId,
          "accepted",
        ),
      };
      return applyTurn(next, event.payload.turn);
    case "turn.started":
    case "turn.cancelling":
    case "turn.completed":
    case "turn.failed":
    case "turn.interrupted":
      return applyTurn(next, event.payload.turn);
    case "agent.progress":
    case "context.compaction":
    case "loop.guard":
    case "task.reflexion": {
      const turn = next.activeTurn;
      if (!turn || turn.turnId !== event.turnId || turn.taskId !== event.taskId ||
          turn.status !== "running") return next;
      if (event.type === "agent.progress") {
        return { ...next, activity: agentProgressLabel(event.payload.phase) ?? next.activity };
      }
      // A retry and its recheck describe one action, even with other events between them.
      const key = event.type === "task.reflexion" ? "reflexion" : "event:" + event.eventSeq;
      const label = event.type === "task.reflexion"
        ? reflexionNotice(event.payload)
        : conversationNotice(event.type, event.payload);
      if (!label) return next;
      return {
        ...next,
        turnNotices: {
          ...next.turnNotices,
          [turn.turnId]: { ...next.turnNotices[turn.turnId], [key]: label },
        },
      };
    }
    case "tool.started":
      if (event.turnId !== next.activeTurn?.turnId) return next;
      if (isTerminal(next.activeTurn.status)) return next;
      return {
        ...next,
        status: "working",
        activity: "正在使用工具…",
        hasToolActivity: true,
        toolSteps: upsertToolStep(next.toolSteps, {
          id: event.payload.stepId,
          name: event.payload.toolName,
          status: "running",
        }),
      };
    case "tool.completed":
      if (event.turnId !== next.activeTurn?.turnId) return next;
      if (isTerminal(next.activeTurn.status)) return next;
      return {
        ...next,
        status: "working",
        activity: "正在处理…",
        completedStepCount: next.completedStepCount + 1,
        hasToolActivity: true,
        toolSteps: upsertToolStep(next.toolSteps, {
          id: event.payload.stepId,
          name: event.payload.toolName,
          status: event.payload.status,
        }),
      };
    case "tool.progress":
      if (event.turnId !== next.activeTurn?.turnId) return next;
      if (isTerminal(next.activeTurn.status)) return next;
      return {
        ...next,
        status: "working",
        activity: "正在筛选简历…",
        toolProgress: { ...event.payload },
        hrRefreshToken: next.hrRefreshToken + 1,
      };
    case "output.started":
      if (isSnapshotReplay(next, event.eventSeq)) return next;
      return startOutput(next, event);
    case "output.delta":
      if (isSnapshotReplay(next, event.eventSeq)) return next;
      return appendOutput(next, event);
    case "output.completed":
      if (isSnapshotReplay(next, event.eventSeq)) return next;
      return completeOutput(next, event);
  }
}

function reflexionNotice(
  payload: Extract<ConversationPublicEvent, { type: "task.reflexion" }>["payload"],
): string {
  if (payload.phase === "retry") {
    return payload.reflectionPersisted
      ? "已保存修正经验，正在重新执行"
      : "正在重新执行并复检";
  }
  switch (payload.evaluationStatus) {
    case "success": return "已重新执行，复检通过";
    case "failure": return "已重新执行，复检未通过";
    case "unknown": return "已重新执行，复检结果待确认";
  }
}

function isSnapshotReplay(
  state: DailyConversationState,
  eventSeq: string,
): boolean {
  return Boolean(
    state.snapshotWatermark &&
      compareSequence(eventSeq, state.snapshotWatermark) <= 0,
  );
}

function startOutput(
  state: DailyConversationState,
  event: Extract<ConversationPublicEvent, { type: "output.started" }>,
): DailyConversationState {
  if (
    !state.activeTurn ||
    state.activeTurn.turnId !== event.turnId ||
    state.activeTurn.taskId !== event.taskId ||
    isTerminal(state.activeTurn.status)
  ) {
    throw new ConversationOutputProtocolError(
      "公开正文事件与当前 Turn 不匹配",
    );
  }
  if (state.activeOutput && (
    event.payload.mode !== "replace" ||
    state.activeOutput.status !== "streaming" ||
    state.activeOutput.messageId !== event.messageId ||
    state.activeOutput.turnId !== event.turnId ||
    state.activeOutput.taskId !== event.taskId
  )) {
    throw new ConversationOutputProtocolError("公开正文已经开始");
  }
  return {
    ...state,
    status: "streaming",
    activity: null,
    activeOutput: {
      messageId: event.messageId,
      turnId: event.turnId,
      taskId: event.taskId,
      lastOutputSeq: "0",
      content: "",
      status: "streaming",
    },
  };
}

function appendOutput(
  state: DailyConversationState,
  event: Extract<ConversationPublicEvent, { type: "output.delta" }>,
): DailyConversationState {
  const output = requireOutputIdentity(state, event);
  if (output.status !== "streaming") {
    throw new ConversationOutputProtocolError("公开正文已经结束");
  }
  const expected = (BigInt(output.lastOutputSeq) + BigInt(1)).toString();
  if (event.payload.outputSeq !== expected) {
    throw new ConversationOutputProtocolError(
      `公开正文序号不连续：期望 ${expected}，收到 ${event.payload.outputSeq}`,
    );
  }
  return {
    ...state,
    activeOutput: {
      ...output,
      lastOutputSeq: event.payload.outputSeq,
      content: output.content + event.payload.delta,
    },
  };
}

function completeOutput(
  state: DailyConversationState,
  event: Extract<ConversationPublicEvent, { type: "output.completed" }>,
): DailyConversationState {
  const output = requireOutputIdentity(state, event);
  if (output.status !== "streaming") {
    throw new ConversationOutputProtocolError("公开正文已经结束");
  }
  if (
    event.payload.outputSeq !== output.lastOutputSeq ||
    event.payload.charCount !== Array.from(output.content).length
  ) {
    throw new ConversationOutputProtocolError("公开正文完成校验失败");
  }
  return { ...state, activeOutput: { ...output, status: "completed" } };
}

function requireOutputIdentity(
  state: DailyConversationState,
  event: Extract<
    ConversationPublicEvent,
    { type: "output.delta" | "output.completed" }
  >,
): DailyActiveOutput {
  const output = state.activeOutput;
  if (
    !output ||
    output.messageId !== event.messageId ||
    output.turnId !== event.turnId ||
    output.taskId !== event.taskId ||
    state.activeTurn?.turnId !== event.turnId ||
    state.activeTurn.taskId !== event.taskId
  ) {
    throw new ConversationOutputProtocolError(
      "公开正文事件与当前 Turn 不匹配",
    );
  }
  return output;
}

function applyTurn(
  state: DailyConversationState,
  turn: DailyActiveTurn,
): DailyConversationState {
  if (
    state.activeTurn?.turnId === turn.turnId &&
    isTerminal(state.activeTurn.status) &&
    !isTerminal(turn.status)
  ) {
    return state;
  }
  const isNewTurn = state.activeTurn?.turnId !== turn.turnId;
  const activeOutput =
    state.activeOutput?.turnId === turn.turnId &&
    (turn.status === "failed" || turn.status === "interrupted")
      ? { ...state.activeOutput, status: turn.status }
      : state.activeOutput;
  return {
    ...state,
    activeTurn: turn,
    activeOutput,
    status: statusFromTurn(turn.status),
    activity: activityFromTurn(turn.status),
    completedStepCount: isNewTurn ? 0 : state.completedStepCount,
    toolProgress: isNewTurn ? null : state.toolProgress,
    hrRefreshToken:
      isTerminal(turn.status) && !isTerminal(state.activeTurn?.status ?? "queued")
        ? state.hrRefreshToken + 1
        : state.hrRefreshToken,
    hasToolActivity: isNewTurn ? false : state.hasToolActivity,
    toolSteps: isNewTurn ? [] : state.toolSteps,
    notice:
      turn.status === "failed"
        ? "任务执行失败"
        : turn.status === "interrupted"
          ? "生成已停止"
          : null,
  };
}

function upsertToolStep(
  steps: ChatToolStep[],
  step: ChatToolStep,
): ChatToolStep[] {
  const index = steps.findIndex(item => item.id === step.id);
  if (index < 0) return [...steps, step];
  return steps.map((item, itemIndex) => itemIndex === index ? step : item);
}

function bindPending(
  state: Pick<DailyConversationState, "pendingSend" | "messagesById">,
  userMessageId: string,
  turnId: string,
  status: PendingDailySend["status"],
): PendingDailySend | null {
  const pending = state.pendingSend;
  if (!pending) return null;
  if (pending.userMessageId && pending.userMessageId !== userMessageId) {
    return pending;
  }
  if (state.messagesById[userMessageId]) return null;
  return { ...pending, userMessageId, turnId, status };
}

function compareSequence(left: string, right: string): number {
  const a = BigInt(left);
  const b = BigInt(right);
  return a < b ? -1 : a > b ? 1 : 0;
}

function isTerminal(status: DailyTurnStatus): boolean {
  return status === "completed" || status === "failed" || status === "interrupted";
}

function statusRank(status: DailyTurnStatus): number {
  switch (status) {
    case "queued":
      return 1;
    case "running":
      return 2;
    case "cancelling":
      return 3;
    case "completed":
    case "failed":
    case "interrupted":
      return 4;
  }
}

function statusFromTurn(
  status: DailyTurnStatus | undefined,
): DailyConversationStatus {
  switch (status) {
    case "queued":
      return "submitting";
    case "running":
      return "working";
    case "cancelling":
      return "cancelling";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "interrupted":
      return "stopped";
    default:
      return "ready";
  }
}

function activityFromTurn(status: DailyTurnStatus | undefined): string | null {
  switch (status) {
    case "queued":
      return "正在准备…";
    case "running":
      return "正在处理…";
    case "cancelling":
      return "正在停止…";
    default:
      return null;
  }
}
