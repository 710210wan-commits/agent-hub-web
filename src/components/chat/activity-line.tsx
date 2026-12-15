import { useEffect, useRef, useState } from "react";

import type { ChatRunView } from "@/features/chat/reducer/chat-state";

const ACTIVE_STATUSES = new Set(["submitting", "working", "streaming"]);

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (minutes < 60) return `${minutes} 分钟 ${remainingSeconds} 秒`;
  const hours = Math.floor(minutes / 60);
  return `${hours} 小时 ${minutes % 60} 分钟`;
}

function useElapsedSeconds(active: boolean): number {
  const [startedAt, setStartedAt] = useState(() => Date.now());
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const wasActive = useRef(active);

  useEffect(() => {
    if (active && !wasActive.current) {
      setStartedAt(Date.now());
      setElapsedSeconds(0);
    }
    wasActive.current = active;
  }, [active]);

  useEffect(() => {
    const update = () => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAt) / 1_000)));
    };
    update();
    if (!active) return;
    const timer = window.setInterval(update, 1_000);
    return () => window.clearInterval(timer);
  }, [active, startedAt]);

  return elapsedSeconds;
}

function currentActivityLabel(run: ChatRunView): string {
  if (run.status === "submitting") return "正在创建任务";
  if (run.status === "streaming") return "正在输出答案";
  if (run.status === "completed") return "工作已完成";
  if (run.status === "stopped") return "工作已停止";
  if (run.status === "disconnected") return "连接已断开，工作记录已保留";
  if (run.status === "failed") return "本次工作未完成";
  if (!run.activity || run.activity === "正在处理请求") return "正在思考并规划下一步";
  if (/^已(完成|读取)/.test(run.activity)) return "正在分析结果并规划下一步";
  return run.activity;
}

function completedActivityLabel(label: string): string {
  return label.startsWith("正在") ? `已${label.slice(2)}` : label;
}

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
  const active = ACTIVE_STATUSES.has(run.status);
  const elapsedSeconds = useElapsedSeconds(active);
  const [expandedOverride, setExpandedOverride] = useState<boolean | undefined>(undefined);
  const expanded = expandedOverride ?? (run.status === "working" || run.status === "submitting");

  // Persistent notices (e.g. context compaction) stay visible under the
  // assistant message regardless of run status.
  const notices = <RunNotices notices={run.notices} />;
  const hasWork = active || run.activityHistory.length > 0 || run.completedStepCount > 0;
  if (!hasWork) return notices;

  const currentIsPending = run.status === "working"
    && run.activity === run.activityHistory.at(-1)
    && run.activity.startsWith("正在");
  const completedActivities = currentIsPending
    ? run.activityHistory.slice(0, -1)
    : run.activityHistory;
  const stepCount = Math.max(run.completedStepCount, run.activityHistory.length);

  return (
    <>
      <section
        className={`activity-line${active ? " is-active" : ""}`}
        aria-label="工作进度"
        data-testid="activity-line"
      >
        <div className="activity-heading">
          <span className="activity-status-icon" aria-hidden="true">
            {active ? <span className="activity-dot" /> : "✓"}
          </span>
          <div className="activity-summary">
            <div className="activity-current" role="status" aria-live="polite" aria-atomic="true">
              {currentActivityLabel(run)}
            </div>
            <div className="activity-meta">
              <span>{active ? "已工作" : "共用时"} {formatDuration(elapsedSeconds)}</span>
              {stepCount > 0 ? (
                <span>{active ? `已记录 ${stepCount} 个步骤` : `已完成 ${stepCount} 个步骤`}</span>
              ) : null}
            </div>
          </div>
          {completedActivities.length > 0 ? (
            <button
              className="activity-toggle"
              type="button"
              aria-expanded={expanded}
              aria-controls="activity-history"
              onClick={() => setExpandedOverride(!expanded)}
            >
              {expanded ? "收起工作过程" : "展开工作过程"}
            </button>
          ) : null}
        </div>
        {expanded && completedActivities.length > 0 ? (
          <ol className="activity-history" id="activity-history" data-testid="activity-history">
            {completedActivities.map((label, index) => (
              <li className="activity-history-item" key={`${index}-${label}`}>
                <span className="activity-history-marker" aria-hidden="true">✓</span>
                <span>{completedActivityLabel(label)}</span>
              </li>
            ))}
          </ol>
        ) : null}
      </section>
      {notices}
    </>
  );
}
