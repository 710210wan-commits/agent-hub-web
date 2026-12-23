import { render, screen } from "@testing-library/react";
import { it, vi, expect } from "vitest";
import SkillsLayout from "./layout";
const ctx = vi.hoisted(() => ({ segment: "", grants: [] as string[] }));
vi.mock("next/navigation", () => ({
  useSelectedLayoutSegment: () => ctx.segment,
}));
vi.mock("@/providers/auth-provider", () => ({
  usePermission: () => ({ can: (a: string) => ctx.grants.includes(a) }),
}));
vi.mock("@/components/shell/app-shell", () => ({
  AppShell: ({ children }: { children: React.ReactNode }) => children,
}));
it.each([
  ["creator", "skill.create"],
  ["drafts", "skill.create"],
  ["review", "skill.review"],
  ["manage", "skill.publish"],
  ["mine", "skill.use"],
  ["", "skill.use"],
])("blocks unauthorized %s before child mounts", (segment, grant) => {
  ctx.segment = segment;
  ctx.grants = [];
  const child = vi.fn(() => null);
  const Page = child;
  const view = render(
    <SkillsLayout>
      <Page />
    </SkillsLayout>,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("权限不足");
  expect(child).not.toHaveBeenCalled();
  ctx.grants = [grant, "skill.use"];
  view.rerender(
    <SkillsLayout>
      <Page />
    </SkillsLayout>,
  );
  expect(child).toHaveBeenCalled();
});
