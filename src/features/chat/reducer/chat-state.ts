import type { ChatMessage, ChatSelectionSnapshot } from "../contracts/chat";

export type ChatRunState =
  | "idle"
  | "submitting"
  | "working"
  | "streaming"
  | "stopped"
  | "completed"
  | "disconnected"
  | "failed";

export interface ChatToolStep {
  id: string;
  name: string;
  status: "running" | "completed" | "failed";
}

export interface ChatRunView {
  status: ChatRunState;
  runId: string | null;
  assistantMessageId: string | null;
  activity: string | null;
  /** Ordered, user-safe activity labels used by the expandable work record. */
  activityHistory: string[];
  notice: string | null;
  /** Persistent user-safe notices (e.g. context compaction); survive completion. */
  notices: string[];
  completedStepCount: number;
  hasToolActivity?: boolean;
  toolSteps?: ChatToolStep[];
  selectedSkillNames?: string[];
}

export interface ChatState {
  messages: ChatMessage[];
  /** Historical run notices restored independently of the active run. */
  noticesByMessageId: Record<string, string[]>;
  draftSelection: ChatSelectionSnapshot;
  sessionId: string | null;
  sessionStatus: "idle" | "loading" | "ready" | "not-found" | "failed";
  sessionError: string | null;
  run: ChatRunView;
}

export function createEmptySelection(): ChatSelectionSnapshot {
  return { knowledgeBaseIds: [], skillIds: [], mcpServerIds: [] };
}

export function createInitialChatState(sessionId?: string): ChatState {
  return {
    messages: [],
    noticesByMessageId: {},
    draftSelection: createEmptySelection(),
    sessionId: sessionId ?? null,
    sessionStatus: sessionId ? "loading" : "idle",
    sessionError: null,
    run: {
      status: "idle",
      runId: null,
      assistantMessageId: null,
      activity: null,
      activityHistory: [],
      notice: null,
      notices: [],
      completedStepCount: 0,
    },
  };
}
