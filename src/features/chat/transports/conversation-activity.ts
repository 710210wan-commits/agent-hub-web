import { readString, type ProjectsNewEvent } from "./projects-new-contract";

export function readNumber(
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

export function agentProgressLabel(phase: string | undefined): string | undefined {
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

export function conversationNotice(
  type: "context.compaction" | "loop.guard" | "task.reflexion",
  event: ProjectsNewEvent,
): string | undefined {
  switch (type) {
    case "context.compaction": {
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
      return `${prefix}${ratios}${counts}`;
    }
    case "loop.guard":
      return formatLoopGuardNotice(event);
    case "task.reflexion": {
      if (readString(event, "phase") !== "retry") return undefined;
      const label = event.reflectionPersisted === true
        ? "首次执行未通过检查，已保存修正经验，正在重新执行并再次验证"
        : "首次执行未通过检查，正在根据真实错误重新执行并再次验证";
      return label;
    }
  }
}
