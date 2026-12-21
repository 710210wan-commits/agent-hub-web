"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { legacyDestination, withMode, type AppMode } from "@/config/modes";

const nativeMode = { mode: "daily" } as const;
const ModeContext = createContext<{ mode: AppMode } | null>(null);

export function ModeProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const search = useSearchParams().toString();
  const params = new URLSearchParams(search);
  const legacy = legacyDestination(pathname, params);
  const canonical = params.get("mode") === "1" && params.getAll("mode").length === 1;

  useEffect(() => {
    try {
      sessionStorage.removeItem("agent-hub:skill-route:work");
      sessionStorage.removeItem("agent-hub:skill-route:daily");
    } catch {
      // Storage can be disabled. No route depends on it.
    }
  }, []);

  useEffect(() => {
    if (legacy) router.replace(legacy);
    else if (!canonical) router.replace(withMode(pathname + "?" + search + window.location.hash, "daily"));
  }, [canonical, legacy, pathname, router, search]);

  if (legacy) return null;
  if (params.get("notice") === "legacy-work") {
    const skill = pathname === "/skills";
    const history = pathname === "/history";
    return (
      <main className="auth-gate">
        <h1>{skill ? "旧工作模式的 Skill 未迁移" : "旧工作模式会话未迁移"}</h1>
        <p className="auth-gate-message">工作模式已停用，此链接无法打开原有内容。</p>
        <a className="kb-primary-button" href={skill ? "/skills?mode=1" : history ? "/history?mode=1" : "/chat?mode=1"}>
          {skill ? "进入 Skill 广场" : history ? "进入历史对话" : "进入新对话"}
        </a>
      </main>
    );
  }
  return <ModeContext.Provider value={nativeMode}>{children}</ModeContext.Provider>;
}

export function useAppMode() {
  const value = useContext(ModeContext);
  if (!value) throw new Error("useAppMode 必须在 ModeProvider 内使用");
  return value;
}
