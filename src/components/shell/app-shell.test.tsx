import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ModeProvider } from "@/providers/mode-provider";
import { AuthProvider } from "@/providers/auth-provider";

import { AppShell } from "./app-shell";

const pageState = vi.hoisted(() => ({ pathname: "/chat" }));
const replace = vi.fn();
const push = vi.fn();
const randomUUID = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => pageState.pathname,
  useRouter: () => ({ push, replace }),
  useSearchParams: () => new URLSearchParams("mode=daily&panel=open"),
}));

describe("AppShell", () => {
  beforeEach(() => {
    pageState.pathname = "/chat";
    replace.mockClear();
    push.mockClear();
    randomUUID.mockReset();
    randomUUID.mockReturnValueOnce("draft-1").mockReturnValueOnce("draft-2");
    vi.stubGlobal("crypto", { randomUUID });
  });

  it("renders the approved brand and navigation without internal runtime labels", async () => {
    render(
      <AuthProvider client={{
        getAuthStatus: async () => ({ user: { id: "member", displayName: "Member", capabilities: ["skill.use"] } }),
        login: vi.fn(),
        logout: vi.fn(),
      }}>
        <ModeProvider>
          <AppShell title="新对话">内容</AppShell>
        </ModeProvider>
      </AuthProvider>,
    );

    expect(screen.queryByRole("link", { name: "Skill" })).toBeNull();
    await screen.findByRole("link", { name: "Skill" });
    expect(screen.getByText("智能体平台")).toBeInTheDocument();
    expect(screen.queryByText("AgentLoop")).not.toBeInTheDocument();
    expect(screen.queryByText("Workflow")).not.toBeInTheDocument();

    const navigation = screen.getByRole("navigation", { name: "主导航" });
    expect(
      within(navigation)
        .getAllByRole("link")
        .map((link) => link.textContent?.trim()),
    ).toEqual([
      "新对话",
      "历史对话",
      "助手广场",
      "GIS 工作台",
      "知识库",
      "Skill",
      "MCP",
      "设置",
    ]);

    for (const link of within(navigation).getAllByRole("link")) {
      if (link.textContent?.trim() === "GIS 工作台") {
        expect(link).toHaveAttribute(
          "href",
          process.env.NEXT_PUBLIC_LEGACY_FRONTEND_URL ?? "http://localhost:5000",
        );
        expect(link).toHaveAttribute("target", "_blank");
        expect(link).toHaveAttribute("rel", "noopener noreferrer");
      } else if (link.textContent?.trim() === "助手广场") {
        expect(link).toHaveAttribute("href", "/assistants");
      } else {
        expect(link).toHaveAttribute("href", expect.stringContaining("mode=1"));
      }
      expect(link).toHaveAccessibleName(link.textContent?.trim());
      expect(link).toHaveAttribute("aria-label", link.textContent?.trim());
    }
  });

  it("normalizes the daily URL while preserving unrelated query parameters", () => {
    render(
      <AuthProvider>
        <ModeProvider>
          <AppShell title="新对话">内容</AppShell>
        </ModeProvider>
      </AuthProvider>,
    );

    expect(screen.queryByRole("button", { name: /^(决策|工作)$/ })).toBeNull();

    expect(replace).toHaveBeenCalledWith("/chat?mode=1&panel=open");
  });

  it("starts each new chat with a draft nonce rather than a fake conversation", () => {
    render(
      <AuthProvider>
        <ModeProvider>
          <AppShell title="新对话">内容</AppShell>
        </ModeProvider>
      </AuthProvider>,
    );

    const newChat = screen.getByRole("link", { name: "新对话" });
    fireEvent.click(newChat);
    fireEvent.click(newChat);

    expect(push).toHaveBeenNthCalledWith(1, "/chat?mode=1&draft=draft-1");
    expect(push).toHaveBeenNthCalledWith(2, "/chat?mode=1&draft=draft-2");
    expect(push.mock.calls.flat().join(" ")).not.toContain("conversation=");
  });
  it.each(["/knowledge", "/knowledge/kb-1", "/mcp", "/mcp/server-1", "/assistants", "/assistants/resume-screening"])("hides mode switching on shared resource %s with native navigation", pathname => {
    pageState.pathname = pathname;
    render(<AuthProvider><ModeProvider><AppShell title="共享资源">资源</AppShell></ModeProvider></AuthProvider>);
    expect(screen.queryByRole("button", { name: "决策" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "工作" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "新对话" })).toHaveAttribute("href", "/chat?mode=1");
  });

});
