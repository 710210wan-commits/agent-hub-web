"use client";

import { useCallback, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { ChatPage } from "@/components/chat/chat-page";
import { DailySessionView } from "@/components/chat/daily-session-view";
import { AppShell } from "@/components/shell/app-shell";
import { readPublicRuntimeConfig } from "@/config/env";
import { useAppMode } from "@/providers/mode-provider";
import { RESUME_ANALYSIS_ID } from "@/features/assistants/resume-analysis/paths";
import type { MockRunScenario } from "@/features/chat/fixtures/default-run";
import { useAuth } from "@/providers/auth-provider";
import { createChatTransport } from "@/features/chat/transports/create-transport";
import { createDailyCapabilityClient } from "@/features/chat/capabilities/daily-capability-client";
import { createDailySessionClient } from "@/features/chat/transports/daily-session-client";
import { createMockTransport } from "@/features/chat/transports/mock-transport";
import { createProjectsNewTransport } from "@/features/chat/transports/projects-new-transport";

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
  const { mode } = useAppMode();
  const e2eScenariosEnabled =
    process.env.NODE_ENV !== "production" &&
    process.env.NEXT_PUBLIC_E2E_SCENARIOS === "1";
  const conversation = searchParams.get("conversation") || undefined;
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
  const isAssistant = assistantId === "resume-screening" || assistantId === RESUME_ANALYSIS_ID;
  const draft = searchParams.get("draft") || undefined;
  const routeKey = conversation
    ? `${mode}:conversation:${conversation}`
    : `${mode}:draft:${draft ?? "default"}`;
  const route = useMemo(() => {
    const config = readPublicRuntimeConfig();
    const options = { apiBaseUrl: config.apiBaseUrl };
    if (backendOverride === "real") {
      return { transport: createProjectsNewTransport({ ...options, onAuthRequired: invalidate }) };
    }
    if (requestedMockScenario) {
      const delayMs = Number.isFinite(requestedDelay)
        ? Math.min(2_000, Math.max(50, requestedDelay))
        : undefined;
      return { transport: createMockTransport({ scenario: requestedMockScenario, delayMs }) };
    }
    // Capability selection belongs to a conversation Turn, never a legacy task.
    if (config.transport === "projects-new" || isAssistant) {
      return {
        client: createDailySessionClient(options),
        capabilityClient: createDailyCapabilityClient(options),
      };
    }
    return { transport: createChatTransport(config, invalidate) };
  }, [backendOverride, invalidate, isAssistant, requestedDelay, requestedMockScenario]);
  const onSessionResolved = useCallback(
    (sessionId: string) => {
      const next = new URLSearchParams(search);
      next.set("mode", "1");
      next.set("conversation", sessionId);
      next.delete("draft");
      router.replace(`/chat?${next.toString()}`);
    },
    [router, search],
  );

  if (route.client) {
    const title = assistantId === "resume-screening" ? "简历筛选助手"
      : assistantId === RESUME_ANALYSIS_ID ? "单份简历分析" : conversation ? "历史会话" : "新对话";
    return (
      <AppShell title={title}>
        <div className="chat-page">
          <div className="chat-scroll-region daily-session-scroll-region">
            <DailySessionView
              client={route.client}
              capabilityClient={route.capabilityClient}
              conversationId={conversation}
              draftId={draft}
              onConversationResolved={onSessionResolved}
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
      transport={route.transport}
    />
  );
}
