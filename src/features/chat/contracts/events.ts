export type ChatStreamEvent =
  | { type: "run.connected"; runId: string }
  | {
      type: "activity.update";
      label: string;
      completedStepCount?: number;
    }
  | { type: "answer.delta"; delta: string }
  // Reflexion rejected the current visible draft; the same answer bubble will
  // receive a fresh stream rather than appending another answer.
  | { type: "answer.reset" }
  // Persistent, user-safe run notice (e.g. context compaction): stays visible
  // under the assistant message after completion, unlike transient activity.
  | { type: "notice.add"; label: string }
  | { type: "answer.done"; content?: string }
  | { type: "run.stopped"; reason: string }
  | { type: "run.disconnected"; warning: string }
  | { type: "run.failed"; message: string };
