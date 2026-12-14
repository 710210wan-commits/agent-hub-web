export type ChatStreamEvent =
  | { type: "run.connected"; runId: string }
  | {
      type: "activity.update";
      label: string;
      completedStepCount?: number;
    }
  | { type: "answer.delta"; delta: string }
  // Persistent, user-safe run notice (e.g. context compaction): stays visible
  // under the assistant message after completion, unlike transient activity.
  | { type: "notice.add"; label: string }
  | { type: "answer.done"; content?: string }
  | { type: "run.stopped"; reason: string }
  | { type: "run.disconnected"; warning: string }
  | { type: "run.failed"; message: string };
