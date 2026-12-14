import type { ChatRunView } from "@/features/chat/reducer/chat-state";

export function RunNotices({ notices }: { notices: string[] }) {
  if (notices.length === 0) return null;
  return (
    <div className="run-notices" data-testid="run-notices">
      {notices.map((label, index) => (
        <p className="run-notice" key={index}>
          {label}
        </p>
      ))}
    </div>
  );
}

export function ActivityLine({ run }: { run: ChatRunView }) {
  // Persistent notices (e.g. context compaction) stay visible under the
  // assistant message regardless of run status.
  const notices = <RunNotices notices={run.notices} />;

  if (run.status === "working" && run.activity) {
    return (
      <>
        <div className="activity-line" data-testid="activity-line">
          <span className="activity-dot" />
          <span>{run.activity}</span>
        </div>
        {notices}
      </>
    );
  }

  if (
    run.completedStepCount > 0 &&
    ["streaming", "completed", "stopped", "disconnected"].includes(run.status)
  ) {
    return (
      <>
        <button className="completed-steps" type="button">
          已完成 {run.completedStepCount} 个步骤
        </button>
        {notices}
      </>
    );
  }

  return notices;
}
