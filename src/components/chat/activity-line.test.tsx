import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatRunView } from "@/features/chat/reducer/chat-state";

import { ActivityLine } from "./activity-line";

const workingRun: ChatRunView = {
  status: "working",
  runId: "run-1",
  assistantMessageId: "assistant-1",
  activity: "正在调用SQL 查询",
  activityHistory: ["正在处理请求", "正在调用SQL 查询"],
  notice: null,
  notices: [],
  completedStepCount: 2,
};

describe("ActivityLine", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows elapsed work time and lets users collapse the safe activity history", () => {
    vi.useFakeTimers();
    render(<ActivityLine run={workingRun} />);

    expect(screen.getByText("正在调用SQL 查询")).toBeInTheDocument();
    expect(screen.getByText("已处理请求")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.getByText("已工作 3 秒")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "收起工作过程" }));
    expect(screen.queryByTestId("activity-history")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "展开工作过程" }));
    expect(screen.getByTestId("activity-history")).toBeInTheDocument();
  });

  it("keeps a completed summary and expands the full work record on demand", () => {
    render(
      <ActivityLine
        run={{ ...workingRun, status: "completed", activity: null }}
      />,
    );

    expect(screen.getByText("工作已完成")).toBeInTheDocument();
    expect(screen.getByText("已完成 2 个步骤")).toBeInTheDocument();
    expect(screen.queryByTestId("activity-history")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "展开工作过程" }));
    expect(screen.getByText("已处理请求")).toBeInTheDocument();
    expect(screen.getByText("已调用SQL 查询")).toBeInTheDocument();
  });
});
