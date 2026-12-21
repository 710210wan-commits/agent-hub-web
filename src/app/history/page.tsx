"use client";

import { useMemo } from "react";
import { DailySessionHistory } from "@/components/chat/daily-session-history";
import { AppShell } from "@/components/shell/app-shell";
import { createDailySessionClient } from "@/features/chat/transports/daily-session-client";

export default function HistoryPage() {
  const client = useMemo(() => createDailySessionClient(), []);
  return (
    <AppShell title="历史对话">
      <section className="resource-page">
        <header className="page-heading">
          <div>
            <h1>历史对话</h1>
            <p>查看、创建并管理决策持久会话</p>
          </div>
        </header>
        <DailySessionHistory client={client} />
      </section>
    </AppShell>
  );
}
