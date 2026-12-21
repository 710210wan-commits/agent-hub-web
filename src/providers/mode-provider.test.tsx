import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";


import { ModeProvider, useAppMode } from "./mode-provider";

const navigation = vi.hoisted(() => ({
  pathname: "/skills/workspace-files",
  replace: vi.fn(),
  search: "mode=work",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

function Probe() {
  const { mode } = useAppMode();
  return <p>mounted-{mode}</p>;
}

describe("native navigation", () => {
  beforeEach(() => {
    navigation.replace.mockClear();
    window.sessionStorage.clear();
    window.history.replaceState({}, "", "/");
  });

  it.each([
    ["/chat", "mode=work&thread=old&conversation=old&draft=d", "/chat"],
    ["/history", "mode=2&thread_id=old", "/history"],
    ["/chat", "mode=1&mode=2&conversation=old&assistant=resume-analysis", "/chat"],
    ["/skills/old", "mode=work", "/skills"],
    ["/skills/drafts/old", "mode=2", "/skills"],
    ["/skills/creator", "mode=work&draftId=old", "/skills"],
  ])("blocks retired identifiers before mounting %s?%s", (path, search, base) => {
    navigation.pathname = path;
    navigation.search = search;
    const view = render(<ModeProvider><Probe /></ModeProvider>);
    expect(screen.queryByText(/mounted-/)).toBeNull();
    expect(navigation.replace).toHaveBeenCalledWith(base + "?mode=1&notice=legacy-work");
    navigation.pathname = base;
    navigation.search = "mode=1&notice=legacy-work";
    view.rerender(<ModeProvider><Probe /></ModeProvider>);
    expect(screen.getByRole("heading")).toHaveTextContent("未迁移");
    expect(screen.getByRole("link")).toHaveAttribute("href", base + "?mode=1");
    expect(screen.queryByText(/mounted-/)).toBeNull();
    expect(navigation.replace).toHaveBeenCalledTimes(1);
  });

  it("does not restore legacy Skill preferences", () => {
    sessionStorage.setItem("agent-hub:skill-route:work", "/skills/old?mode=2");
    navigation.pathname = "/skills";
    navigation.search = "mode=work";
    render(<ModeProvider><Probe /></ModeProvider>);
    expect(navigation.replace).toHaveBeenCalledWith("/skills?mode=1");
    expect(sessionStorage.getItem("agent-hub:skill-route:work")).toBeNull();
  });

  it.each([
    ["/chat","mode=daily&conversation=native&assistant=resume-screening"],
    ["/skills/creator","mode=daily&draftId=native"],
    ["/knowledge/table","mode=daily&tab=files"],
  ])("preserves Daily query and fragment on %s", (path, search) => {
    navigation.pathname = path;
    navigation.search = search;
    window.history.replaceState({}, "", path + "?" + search + "#anchor");
    render(<ModeProvider><Probe /></ModeProvider>);
    expect(screen.getByText("mounted-daily")).toBeInTheDocument();
    expect(navigation.replace).toHaveBeenCalledWith(path + "?" + search.replace("daily", "1") + "#anchor");
  });
});
