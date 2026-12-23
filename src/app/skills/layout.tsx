"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import type { ReactNode } from "react";

import { AppShell } from "@/components/shell/app-shell";
import { usePermission } from "@/providers/auth-provider";

function permissionFor(segment: string | null) {
  switch (segment) {
    case "creator":
    case "drafts":
      return "skill.create";
    case "review":
      return "skill.review";
    case "manage":
      return "skill.publish";
    default:
      return "skill.use";
  }
}

export default function SkillsLayout({ children }: { children: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const { can } = usePermission();
  if (can(permissionFor(segment))) return children;
  return (
    <AppShell title="Skill">
      <section className="state-card error-state" role="alert">
        <h2>权限不足</h2>
        <p>当前账号无法访问此页面。</p>
        {can("skill.use") ? (
          <Link href="/skills?mode=1">返回 Skill 广场</Link>
        ) : (
          <Link href="/chat?mode=1">返回新对话</Link>
        )}
      </section>
    </AppShell>
  );
}
