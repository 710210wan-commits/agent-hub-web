import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AuthProvider } from "@/providers/auth-provider";
import { SettingsPageContent } from "./settings-page";

describe("SettingsPageContent", () => {
  it("shows only model, evaluation and API placeholders, defaulting to model", () => {
    render(
      <AuthProvider>
        <SettingsPageContent />
      </AuthProvider>,
    );

    expect(screen.getByRole("tab", { name: "模型" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("heading", { name: "模型设置" }),
    ).toBeInTheDocument();
    expect(screen.getByText("模型配置待接入")).toBeInTheDocument();
    expect(screen.queryByText(/Workflow/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "评测" }));
    expect(
      screen.getByRole("heading", { name: "评测设置" }),
    ).toBeInTheDocument();
    expect(screen.getByText("评测配置待接入")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: "API" }));
    expect(
      screen.getByRole("heading", { name: "API 设置" }),
    ).toBeInTheDocument();
    expect(screen.getByText("API 配置待接入")).toBeInTheDocument();
  });
});
it.each([
  [undefined, ["user.manage"], false],
  ["file", ["user.manage"], false],
  ["database", [], false],
  ["database", ["user.manage"], true],
] as const)(
  "guards user management %s %s",
  async (authMode, capabilities, allowed) => {
    const user = { id: "sam", displayName: "User", authMode, capabilities };
    render(
      <AuthProvider
        client={{
          getAuthStatus: async () => ({ user }),
          login: vi.fn(),
          logout: vi.fn(),
        }}
      >
        <SettingsPageContent />
      </AuthProvider>,
    );
    await screen.findByRole("tab", { name: "模型" });
    expect(!!screen.queryByRole("tab", { name: "用户管理" })).toBe(allowed);
  },
);
