export type AppMode = "daily";

export function isLegacyWork(value: string | null): boolean {
  return value === "work" || value === "2";
}

export function withMode(pathname: string, mode: AppMode): string {
  const url = new URL(pathname, "https://agent-hub.local");
  url.searchParams.set("mode", serializeMode(mode));
  return `${url.pathname}?${url.searchParams.toString()}${url.hash}`;
}

export function serializeMode(mode: AppMode): "1" {
  if (mode !== "daily") throw new Error("不支持该会话模式");
  return "1";
}

const legacyIds = /^(?:thread|conversation|draft|resource|skill|submission|publication|session|agent|assistant|run|task)(?:_?id)?$|^(?:slug|id)$/i;

// Return a clean destination before a legacy resource can mount a native client.
export function legacyDestination(pathname: string, search: URLSearchParams): string | null {
  const modes = search.getAll("mode");
  const legacy = modes.some(isLegacyWork) ||
    (pathname === "/chat" && ["thread", "threadId", "thread_id"].some(key => search.has(key)));
  if (!legacy) return null;
  const skill = pathname === "/skills" || pathname.startsWith("/skills/");
  const base = skill ? "/skills" : pathname === "/history" ? "/history" : "/chat";
  if ((skill && pathname !== "/skills") || Array.from(search.keys()).some(key => legacyIds.test(key))) {
    return base + "?mode=1&notice=legacy-work";
  }
  const next = new URLSearchParams({ mode: "1" });
  for (const key of ["section", "panel", "tab"]) {
    const value = search.get(key);
    if (value) next.set(key, value);
  }
  return pathname + "?" + next.toString();
}
