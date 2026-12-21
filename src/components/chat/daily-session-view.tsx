"use client";

import { useMemo, useState } from "react";
import type { AssistantClient } from "@/features/assistants/api/assistant-client";
import { RESUME_ANALYSIS_ID } from "@/features/assistants/resume-analysis/paths";
import { ResumeAnalysisSession } from "@/features/assistants/resume-analysis/session-view";
import { defaultDailyCapabilityClient, useDailyCapabilities, type DailyCapabilityClient } from "@/features/chat/capabilities/use-daily-capabilities";
import {
  createHrScreeningClient,
  type HrScreeningClient,
} from "@/features/hr-screening/api/hr-screening-client";
import { HrScreeningView } from "@/features/hr-screening/components/hr-screening-view";
import { ScreeningSummary } from "@/features/hr-screening/components/screening-summary";
import { HrComposerActions } from "@/features/hr-screening/components/hr-composer-actions";
import { useHrScreeningState } from "@/features/hr-screening/session/use-hr-screening-state";

import { ErrorState } from "@/components/states/error-state";
import { InlineError } from "@/components/states/inline-error";
import { LoadingState } from "@/components/states/loading-state";
import {
  createEmptySelection,
  type ChatRunState,
  type ChatRunView,
} from "@/features/chat/reducer/chat-state";
import { useDailyConversation } from "@/features/chat/session/use-daily-conversation";
import { useDailySessionAuthBridge } from "@/features/chat/session/use-daily-session-auth-bridge";
import type { DailySessionClient } from "@/features/chat/transports/daily-session-client";
import type { ConversationCapabilityCatalog } from "@/features/chat/capabilities/contracts";

import { ActivityLine } from "./activity-line";
import { ChatEmptyState } from "./chat-empty-state";
import { Composer } from "./composer";
import { MessageList } from "./message-list";

export function DailySessionView({
  client,
  conversationId,
  draftId,
  onConversationResolved,
  capabilityClient = defaultDailyCapabilityClient,
  hrClient,
  profileClient,
}: {
  client: DailySessionClient;
  conversationId?: string;
  draftId?: string;
  onConversationResolved?(conversationId: string): void;
  capabilityClient?: DailyCapabilityClient;
  hrClient?: HrScreeningClient;
  profileClient?: Pick<AssistantClient, "getResumeProfileSession">;
}) {
  const auth = useDailySessionAuthBridge();
  // Accepting the first Turn promotes this draft in place. Any other navigation
  // starts a fresh composer, including Back to the original draft URL.
  const route = conversationId ? `conversation:${conversationId}` : `draft:${draftId ?? ""}`;
  const [scope, setScope] = useState({ route, revision: 0, acceptedRoute: "" });
  if (scope.route !== route) {
    setScope({
      route,
      revision: scope.revision + (scope.acceptedRoute === route ? 0 : 1),
      acceptedRoute: "",
    });
  }
  if (!auth.enabled) return null;

  return (
    <AuthenticatedDailySessionView
      key={`${auth.identityGeneration}:${scope.revision}`}
      capabilityClient={capabilityClient}
      client={client}
      conversationId={conversationId}
      identityGeneration={auth.identityGeneration}
      hrClient={hrClient}
      profileClient={profileClient}
      onAuthRequired={auth.onAuthRequired}
      onConversationResolved={id => {
        setScope({ ...scope, acceptedRoute: `conversation:${id}` });
        onConversationResolved?.(id);
      }}
    />
  );
}

function AuthenticatedDailySessionView({
  capabilityClient,
  client,
  conversationId,
  identityGeneration,
  hrClient: hrClientOverride,
  profileClient,
  onAuthRequired,
  onConversationResolved,
}: {
  capabilityClient: DailyCapabilityClient;
  client: DailySessionClient;
  conversationId?: string;
  identityGeneration: number;
  hrClient?: HrScreeningClient;
  profileClient?: Pick<AssistantClient, "getResumeProfileSession">;
  onAuthRequired(): void;
  onConversationResolved?(conversationId: string): void;
}) {
  const controller = useDailyConversation({
    client,
    conversationId,
    identityGeneration,
    onAuthRequired,
    onConversationResolved,
  });
  const [input, setInput] = useState("");
  const [selection, setSelection] = useState(createEmptySelection);
  const conversation = controller.state.conversation;
  const isProfile = conversation?.assistantId === RESUME_ANALYSIS_ID;
  const capabilities = useDailyCapabilities(capabilityClient, identityGeneration, onAuthRequired,
    !conversationId || Boolean(conversation && !isProfile));
  const hrClient = useMemo(() => hrClientOverride ?? createHrScreeningClient(), [hrClientOverride]);
  const hrConversationId = controller.state.conversation?.assistantId === "resume-screening"
    ? controller.state.conversation.conversationId : undefined;
  const isHrConversation = Boolean(hrConversationId);
  const hrState = useHrScreeningState({ client: hrClient, conversationId: hrConversationId,
    refreshToken: controller.state.hrRefreshToken, onAuthRequired });
  const submitScreening = (screening: { scope: "incremental" | "rescreen_active"; jobDescriptionVersionId: string }) =>
    controller.submit(screening.scope === "incremental" ? "筛选新简历" : "用当前 JD 重筛已有简历",
      createEmptySelection(), screening);
  const [summaryRequested, setSummaryRequested] = useState(false);
  const [resultSelection, setResultSelection] = useState<{ batchId?: string; candidateId?: string }>(() => {
    if (typeof window === "undefined") return {};
    const params = new URLSearchParams(window.location.search);
    return {
      batchId: params.get("batch") ?? undefined,
      candidateId: params.get("candidate") ?? undefined,
    };
  });
  const selectScreeningResult = (selection: { batchId?: string; candidateId?: string }) => {
    setResultSelection(selection);
    const url = new URL(window.location.href);
    if (selection.batchId) url.searchParams.set("batch", selection.batchId);
    else url.searchParams.delete("batch");
    if (selection.candidateId) url.searchParams.set("candidate", selection.candidateId);
    else url.searchParams.delete("candidate");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  };
  const hasInitialConversation = Boolean(conversationId);
  const isInitialLoading =
    hasInitialConversation &&
    !controller.state.conversation &&
    ["idle", "loading"].includes(controller.state.status);

  if (controller.state.status === "deleted") {
    return <ErrorState message="会话不存在、已删除或不属于当前用户" />;
  }
  if (isInitialLoading && !controller.state.notice) {
    return <LoadingState label="正在加载历史会话…" />;
  }
  if (isInitialLoading && controller.state.notice) {
    return (
      <div className="daily-session-view-state">
        <ErrorState message={controller.state.notice} />
        <button
          className="secondary-button"
          onClick={controller.reconnect}
          type="button"
        >
          重试加载
        </button>
      </div>
    );
  }

  if (isProfile && conversation) {
    return <ResumeAnalysisSession client={profileClient} conversationId={conversation.conversationId} title={conversation.title} />;
  }

  const submit = () => {
    const content = input.trim();
    if (!content) return;
    setInput("");
    void controller.submit(content, selection);
  };
  const run = presentRun(controller.state, capabilities.catalog);
  const showEmpty = controller.messages.length === 0 && !controller.state.conversation;
  const showWaitingActivity = Boolean(
    controller.state.activity && !controller.state.activeOutput?.content,
  );
  const canRegenerate = ["completed", "failed", "stopped"].includes(
    controller.state.status,
  );

  return (
    <section aria-label="决策持久会话" className="daily-session-view">
      {controller.state.conversation ? (
        <header className="daily-session-view-heading">
          <div>
            <span>持久会话</span>
            <h1>{controller.state.conversation.title || "未命名会话"}</h1>
          </div>
        </header>
      ) : null}

      {controller.state.nextCursor ? (
        <button
          className="secondary-button daily-session-load-earlier"
          onClick={() => void controller.loadEarlier()}
          type="button"
        >
          加载更早消息
        </button>
      ) : null}

      {isHrConversation ? (
        <HrScreeningView
          key={controller.state.conversation!.conversationId}
          client={hrClient}
          conversationId={controller.state.conversation!.conversationId}
          onAuthRequired={onAuthRequired}
          sharedState={hrState}
          onCanonicalAction={async () => {
            const jd = hrState.state?.activeJobDescription;
            if (jd) await submitScreening({ scope: "rescreen_active", jobDescriptionVersionId: jd.jobDescriptionVersionId });
          }}
          onSelectionChange={selectScreeningResult}
          returnToSummary={summaryRequested}
          progress={controller.state.toolProgress}
          refreshToken={controller.state.hrRefreshToken}
          selectedBatchId={resultSelection.batchId}
          selectedCandidateId={resultSelection.candidateId}
        />
      ) : null}

      {showEmpty ? (
        <ChatEmptyState mode="daily" onSelectPrompt={setInput} />
      ) : controller.messages.length === 0 ? (
        <section className="state-card empty-state">
          <strong>这个持久会话暂时没有消息</strong>
          <p>可以直接发送第一条消息</p>
        </section>
      ) : (
        <MessageList
          followOutput
          messages={controller.messages}
          noticesByMessageId={Object.fromEntries(
            Object.values(controller.state.messagesById)
              .filter(message => message.role === "assistant")
              .map(message => [message.messageId, Object.values(controller.state.turnNotices[message.turnId] ?? {})]),
          )}
          onRegenerate={canRegenerate ? () => void controller.regenerate() : undefined}
          onOpenScreeningResult={isHrConversation ? batchId => selectScreeningResult({ batchId }) : undefined}
          run={run}
        />
      )}

      {showWaitingActivity ? <ActivityLine run={run} /> : null}
      {controller.state.notice ? (
        <div className="run-actions">
          <InlineError message={controller.state.notice} />
          {controller.state.status === "disconnected" || controller.state.status === "stale" ? (
            <button onClick={controller.reconnect} type="button">
              重新连接
            </button>
          ) : controller.state.pendingSend?.status === "unknown" ||
            controller.state.pendingSend?.status === "failed" ? (
            <button onClick={() => void controller.retrySubmit()} type="button">
              重试发送
            </button>
          ) : null}
        </div>
      ) : null}

      {hrConversationId ? <ScreeningSummary client={hrClient} conversationId={hrConversationId}
        activeCandidateCount={hrState.state?.candidates.filter(candidate => candidate.status === "active").length ?? 0}
        open={summaryRequested && !resultSelection.batchId}
        onClose={() => setSummaryRequested(false)}
        refreshToken={`${controller.state.hrRefreshToken}:${hrState.manualRefresh}`}
        onAuthRequired={onAuthRequired}
        onOpen={(batchId, candidateId) => selectScreeningResult({ batchId, candidateId })} /> : null}

      <Composer
        renderTools={hrConversationId ? sendButton => <HrComposerActions key={hrConversationId} client={hrClient}
          sendButton={sendButton} onOpenSummary={() => setSummaryRequested(true)}
          conversationId={hrConversationId} state={hrState.state} refresh={hrState.refresh}
          onScreen={submitScreening} onAuthRequired={onAuthRequired}
          busy={["submitting", "working", "streaming", "cancelling"].includes(controller.state.status)
            || ["unknown", "failed"].includes(controller.state.pendingSend?.status ?? "")} /> : undefined}
        capabilityMode={isHrConversation ? "locked" : "selectable"}
        capabilityCatalog={capabilities.catalog}
        capabilityNotice={capabilities.notice}
        input={input}
        mode="daily"
        onChange={setInput}
        onSelectionChange={setSelection}
        onSend={submit}
        onStop={() => void controller.cancel()}
        selection={selection}
        status={composerStatus(controller.state.status)}
      />
    </section>
  );
}

function composerStatus(status: string): ChatRunState {
  if (status === "submitting") return "submitting";
  if (status === "working" || status === "cancelling") return "working";
  if (status === "streaming") return "streaming";
  return "idle";
}

function presentedRunStatus(status: string): ChatRunState {
  if (status === "completed") return "completed";
  if (status === "stopped") return "stopped";
  if (status === "failed") return "failed";
  if (status === "disconnected" || status === "stale") return "disconnected";
  return composerStatus(status);
}

function presentRun(input: {
  status: string;
  activity: string | null;
  completedStepCount: number;
  hasToolActivity: boolean;
  toolSteps: ChatRunView["toolSteps"];
  turnNotices: Record<string, Record<string, string>>;
  notice: string | null;
  activeTurn: { turnId: string } | null;
  activeOutput: { messageId: string } | null;
  messagesById: Record<string, {
    messageId: string;
    role: "user" | "assistant";
    turnId: string;
    capabilitySelection?: {
      skillIds: string[];
    } | null;
  }>;
}, capabilityCatalog?: ConversationCapabilityCatalog): ChatRunView {
  const canonicalAssistant = input.activeTurn
    ? Object.values(input.messagesById).find(
        message =>
          message.role === "assistant" &&
          message.turnId === input.activeTurn?.turnId,
      )
    : undefined;
  const turnUser = input.activeTurn
    ? Object.values(input.messagesById).find(
        message => message.role === "user" && message.turnId === input.activeTurn?.turnId,
      )
    : undefined;
  const skillIds = turnUser?.capabilitySelection?.skillIds ?? [];
  const selectedSkillNames = skillIds.map(id => {
    const skill = capabilityCatalog?.skills.items.find(item => item.id === id);
    return skill?.title || skill?.name || id;
  });
  return {
    status:
      input.activity && !input.activeOutput
        ? "working"
        : presentedRunStatus(input.status),
    runId: input.activeTurn?.turnId ?? null,
    assistantMessageId:
      input.activeOutput?.messageId ?? canonicalAssistant?.messageId ?? null,
    activity: input.activity,
    activityHistory: [],
    notices: input.activeTurn ? Object.values(input.turnNotices[input.activeTurn.turnId] ?? {}) : [],
    completedStepCount: input.completedStepCount,
    hasToolActivity: input.hasToolActivity,
    toolSteps: input.toolSteps,
    selectedSkillNames,
    notice: input.notice,
  };
}
