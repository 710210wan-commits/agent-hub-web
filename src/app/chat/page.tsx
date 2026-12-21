"use client";

import { useCallback, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { ChatPage } from "@/components/chat/chat-page";
import { DailySessionView } from "@/components/chat/daily-session-view";
import { AppShell } from "@/components/shell/app-shell";
import { readPublicRuntimeConfig } from "@/config/env";
import { parseMode } from "@/config/modes";
import { RESUME_ANALYSIS_ID } from "@/features/assistants/resume-analysis/paths";
import type { MockRunScenario } from "@/features/chat/fixtures/default-run";
import { useAuth } from "@/providers/auth-provider";
import { createChatTransport } from "@/features/chat/transports/create-transport";
import { createDailySessionClient } from "@/features/chat/transports/daily-session-client";
import { createMockTransport } from "@/features/chat/transports/mock-transport";
import { createProjectsNewTransport } from "@/features/chat/transports/projects-new-transport";
import { createXiaozhiTransport } from "@/features/chat/transports/xiaozhi-transport";

const mockScenarios = new Set<MockRunScenario>([
  "completed",
  "stopped",
  "disconnected",
  "failed",
]);

export default function ChatRoute() {
  const router = useRouter();
  const { invalidate } = useAuth();
  const searchParams = useSearchParams();
  const search = searchParams.toString();
  const mode = parseMode(searchParams.get("mode"));
  const e2eScenariosEnabled =
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_E2E_SCENARIOS === "1";
  const requestedConversation = searchParams.get("conversation") || undefined;
  const conversation = requestedConversation;
  const assistantId = searchParams.get("assistant") || undefined;
  const backendOverride = e2eScenariosEnabled ? searchParams.get("backend") : null;
  const requestedScenario = e2eScenariosEnabled ? searchParams.get("scenario") : null;
  const requestedDelay = e2eScenariosEnabled ? Number(searchParams.get("delay")) : NaN;
  const requestedMockScenario =
    e2eScenariosEnabled &&
    requestedScenario &&
    mockScenarios.has(requestedScenario as MockRunScenario)
      ? (requestedScenario as MockRunScenario)
      : undefined;
  // HR assistants retain their canonical workflow. Ordinary daily conversations
  // use the unified transport so Agent Loop streaming and progress stay visible.
  const useAssistantDaily =
    mode === "daily" &&
    !requestedMockScenario &&
    (assistantId === "resume-screening" || assistantId === RESUME_ANALYSIS_ID);
  const dailyConversation = useAssistantDaily ? requestedConversation : undefined;
  const draft = searchParams.get("draft") || undefined;
  const routeKey = conversation
    ? `${mode}:conversation:${conversation}`
    : `${mode}:draft:${draft ?? "default"}`;
  const transport = useMemo(
    () => {
      if (mode === "work") return createXiaozhiTransport();
      const config = readPublicRuntimeConfig();
      if (backendOverride === "real") {
        return createProjectsNewTransport({ apiBaseUrl: config.apiBaseUrl, onAuthRequired: invalidate });
      }
      if (requestedMockScenario) {
        const delayMs = Number.isFinite(requestedDelay)
          ? Math.min(2_000, Math.max(50, requestedDelay))
          : undefined;
        return createMockTransport({
          scenario: requestedMockScenario,
          delayMs,
        });
      }
      return createChatTransport(config, invalidate);
    },
    [backendOverride, invalidate, mode, requestedDelay, requestedMockScenario],
  );
  const dailySessionClient = useMemo(
    () => (useAssistantDaily ? createDailySessionClient() : undefined),
    [useAssistantDaily],
  );
  const onSessionResolved = useCallback(
    (sessionId: string) => {
      const next = new URLSearchParams(search);
      next.set("mode", mode === "work" ? "2" : "1");
      next.set("conversation", sessionId);
      next.delete("draft");
      router.replace(`/chat?${next.toString()}`);
    },
    [mode, router, search],
  );
  const onDailyConversationResolved = useCallback(
    (conversationId: string) => {
      if (!useAssistantDaily) return;
      const next = new URLSearchParams(search);
      next.set("mode", "1");
      next.set("conversation", conversationId);
      next.delete("draft");
      router.replace(`/chat?${next.toString()}`);
    },
    [router, search, useAssistantDaily],
  );

  if (useAssistantDaily && dailySessionClient) {
    const title = assistantId === "resume-screening" ? "简历筛选助手"
      : assistantId === RESUME_ANALYSIS_ID ? "单份简历分析" : dailyConversation ? "历史会话" : "新对话";
    return (
      <AppShell title={title}>
        <div className="chat-page">
          <div className="chat-scroll-region daily-session-scroll-region">
            <DailySessionView
              client={dailySessionClient}
              conversationId={dailyConversation}
              onConversationResolved={onDailyConversationResolved}
            />
          </div>
        </div>
      </AppShell>
    );
  }

  return (
    <ChatPage
      initialSessionId={conversation}
      key={mode}
      onSessionResolved={onSessionResolved}
      routeKey={routeKey}
      transport={transport}
    />
  );
}
