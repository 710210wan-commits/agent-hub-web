
"use client";

import { FileText, RotateCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { InlineError } from "@/components/states/inline-error";
import { LoadingState } from "@/components/states/loading-state";
import { useAuth } from "@/providers/auth-provider";
import { createAssistantClient, isAssistantClientError, type AssistantClient } from "../api/assistant-client";
import type { CandidateProfileV1, ResumeProfileSession } from "../contracts/generated";
import { RESUME_ANALYSIS_SETUP_PATH } from "./paths";

const statusLabel = {
  waiting_for_parse: "等待解析",
  parsing: "正在解析简历",
  queued: "等待生成画像",
  analyzing: "正在生成画像",
  completed: "分析完成",
  failed: "分析失败",
} satisfies Record<ResumeProfileSession["status"], string>;

type State =
  | { kind: "ready"; snapshot: ResumeProfileSession }
  | { kind: "error"; message: string; retryable: boolean };

export function ResumeAnalysisSession({
  client: clientOverride,
  conversationId,
  title,
  pollIntervalMs = 2_500,
}: {
  client?: Pick<AssistantClient, "getResumeProfileSession">;
  conversationId: string;
  title: string;
  pollIntervalMs?: number;
}) {
  const client = useMemo(() => clientOverride ?? createAssistantClient(), [clientOverride]);
  const { status, identityGeneration, invalidate } = useAuth();
  const [attempt, setAttempt] = useState(0);
  const [resolved, setResolved] = useState<{ key: string; state: State }>();
  const requestKey = `${identityGeneration}:${conversationId}:${attempt}`;
  const state = resolved?.key === requestKey ? resolved.state : undefined;

  useEffect(() => {
    if (status !== "authenticated") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function read() {
      try {
        const snapshot = await client.getResumeProfileSession(conversationId, controller.signal);
        if (controller.signal.aborted) return;
        if (snapshot.status === "completed" && !snapshot.profile) throw new Error("Incomplete profile");
        setResolved({ key: requestKey, state: { kind: "ready", snapshot } });
        if (snapshot.status !== "completed" && snapshot.status !== "failed") {
          timer = setTimeout(() => void read(), pollIntervalMs);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const httpStatus = isAssistantClientError(error) ? error.status : undefined;
        if (httpStatus === 401) {
          invalidate();
          return;
        }
        const message = httpStatus === 403 ? "权限不足，无法查看此画像。"
          : httpStatus === 404 ? "此画像不可用，可能已过期或删除。"
            : "画像状态暂时无法读取，请重试。";
        setResolved({ key: requestKey, state: { kind: "error", message, retryable: httpStatus !== 403 && httpStatus !== 404 } });
      }
    }

    void read();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, conversationId, invalidate, pollIntervalMs, requestKey, status]);

  if (status !== "authenticated") return null;

  return (
    <section className="resume-profile" aria-label="单份简历分析会话">
      <header className="resume-profile-heading">
        <div className="assistant-setup-intro">
          <span className="assistant-setup-mark"><FileText aria-hidden size={22} /></span>
          <div><h1>{title || "单份简历分析"}</h1></div>
        </div>
        <Link className="assistant-secondary-button" href={RESUME_ANALYSIS_SETUP_PATH}>分析另一份简历</Link>
      </header>

      {!state ? <LoadingState label="正在加载画像…" /> : null}
      {state?.kind === "error" ? (
        <div className="assistant-error-stack">
          <InlineError message={state.message} />
          {state.retryable ? <button className="assistant-secondary-button" onClick={() => setAttempt(value => value + 1)} type="button">
            <RotateCw aria-hidden size={14} />重试读取
          </button> : null}
        </div>
      ) : null}
      {state?.kind === "ready" ? <ProfileSnapshot snapshot={state.snapshot} /> : null}
    </section>
  );
}

function ProfileSnapshot({ snapshot }: { snapshot: ResumeProfileSession }) {
  const { profile, jobFit } = snapshot;
  const factsById = new Map(profile?.facts.map(fact => [fact.factId, fact]));
  const factsFor = (ids: string[]) => ids.flatMap(id => {
    const fact = factsById.get(id);
    return fact ? [fact] : [];
  });

  return (
    <>
      <div className="resume-profile-source">
        <span><FileText aria-hidden size={16} />{snapshot.attachment.name}</span>
        <strong aria-live="polite">{statusLabel[snapshot.status]}</strong>
      </div>
      {snapshot.status === "failed" ? <section className="resume-profile-panel">
        <InlineError message={analysisFailure(snapshot.errorCode)} />
        <Link className="assistant-secondary-button" href={RESUME_ANALYSIS_SETUP_PATH}>重新上传简历</Link>
      </section> : null}
      {snapshot.status === "completed" && profile ? (
        <>
          <section className="resume-profile-panel">
            <h2>画像摘要</h2>
            <FactList facts={factsFor(profile.summaryFactIds)} />
          </section>
          {profile.tags.length ? <section className="resume-profile-panel">
            <h2>候选标签</h2>
            <ul className="resume-profile-tags">
              {profile.tags.map(tag => <li key={`${tag.category}:${tag.name}`}><small>{tagLabel[tag.category]}</small>{tag.name}</li>)}
            </ul>
          </section> : null}
          {jobFit ? <div className="resume-profile-match">
            <section className="resume-profile-panel"><h2>匹配点</h2><FactList facts={factsFor(jobFit.matchedFactIds)} /></section>
            <section className="resume-profile-panel"><h2>需核实点</h2><FactList facts={factsFor(jobFit.reviewFactIds)} /></section>
          </div> : null}
          <section className="resume-profile-panel">
            <h2>事实与证据</h2>
            <ul className="resume-profile-facts">
              {profile.facts.map(fact => (
                <li key={fact.factId}>
                  <strong>{factTitle(fact)}</strong>
                  {fact.kind === "experience" ? (
                    <ul className="resume-profile-details">
                      {[fact.dates, ...fact.responsibilities, ...fact.outcomes].filter(Boolean)
                        .map((detail, index) => <li key={index}>{detail}</li>)}
                    </ul>
                  ) : null}
                  <details className="resume-profile-evidence">
                    <summary>查看证据（{fact.evidenceRefs.length}）</summary>
                    {fact.evidenceRefs.map((evidence, index) => <figure key={`${evidence.blockId}:${index}`}>
                      <figcaption>{evidence.location.kind === "page" ? `第 ${evidence.location.pageNumber} 页`
                        : `第 ${evidence.location.ordinal} 段`}</figcaption>
                      <blockquote>{evidence.quote}</blockquote>
                    </figure>)}
                  </details>
                </li>
              ))}
            </ul>
          </section>
        </>
      ) : null}
    </>
  );
}

type Fact = CandidateProfileV1["facts"][number];

const tagLabel = {
  education: "教育", skill: "技能", project: "项目", internship: "实习", work: "工作", award: "奖项",
} satisfies Record<CandidateProfileV1["tags"][number]["category"], string>;

function factTitle(fact: Fact): string {
  switch (fact.kind) {
    case "education": return [fact.institution, fact.major, fact.degree].filter(Boolean).join(" · ") || "教育经历";
    case "skill": return fact.name;
    case "experience": return `${tagLabel[fact.participation]} · ${fact.title}`;
    case "grade": return [fact.value, fact.scale].filter(Boolean).join(" · ");
    case "rank": return fact.rankText;
    case "award": return fact.name;
  }
}

function FactList({ facts }: { facts: Fact[] }) {
  return facts.length ? <ul className="resume-profile-summary">{facts.map(fact => <li key={fact.factId}>{factTitle(fact)}</li>)}</ul>
    : <p className="resume-profile-muted">暂无可展示的事实。</p>;
}

function analysisFailure(code: string | undefined): string {
  switch (code) {
    case "DOCUMENT_OCR_REQUIRED": return "暂不支持扫描件，请上传包含可选中文本的电子版简历。";
    case "RESUME_PROFILE_NO_VERIFIED_FACTS": return "未找到可核验的简历事实，请检查文件后重试。";
    case "RESUME_PROFILE_INPUT_TOO_LARGE": return "简历内容过长，请简化文件后重新上传。";
    default: return "本次分析未完成，请检查文件后重新上传。";
  }
}
