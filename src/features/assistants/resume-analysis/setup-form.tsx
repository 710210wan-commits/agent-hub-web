
"use client";

import Link from "next/link";
import { FileText, RefreshCw, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

import { InlineError } from "@/components/states/inline-error";
import { useAuth } from "@/providers/auth-provider";
import { createAssistantClient, isAssistantClientError, type AssistantClient } from "../api/assistant-client";
import { AssistantDraftFileList } from "../components/draft-file-list";
import {
  CreateResumeProfileSessionRequestSchema,
  type AssistantDefinition,
  type CreateResumeProfileSessionRequest,
} from "../contracts/generated";
import { useUploadDraft } from "../resume-screening/use-upload-draft";

import { resumeAnalysisConversationHref } from "./paths";

const targetRoleSchema = CreateResumeProfileSessionRequestSchema.shape.targetRoleText;
const newRequestId = () => crypto.randomUUID();

export function ResumeAnalysisSetupForm({
  assistant,
  client: clientOverride,
  onCreated,
}: {
  assistant: AssistantDefinition;
  client?: AssistantClient;
  onCreated?(conversationId: string): void;
}) {
  const router = useRouter();
  const { invalidate } = useAuth();
  const client = useMemo(() => clientOverride ?? createAssistantClient(), [clientOverride]);
  const upload = useUploadDraft({ assistantId: assistant.id, client, createRequestId: newRequestId, singleResume: true });
  const [targetRoleText, setTargetRoleText] = useState("");
  const [submitState, setSubmitState] = useState<"ready" | "submitting" | "unknown">("ready");
  const [errorMessage, setErrorMessage] = useState<string>();
  const [draftRejected, setDraftRejected] = useState(false);
  const requestSnapshot = useRef<CreateResumeProfileSessionRequest | null>(null);
  const activeSubmission = useRef<AbortController | null>(null);

  useEffect(() => () => activeSubmission.current?.abort(), []);

  const role = targetRoleSchema.safeParse(targetRoleText.trim() || undefined);
  const editLocked = submitState !== "ready";
  const canSubmit = upload.canSubmit && role.success;
  const draftUploading = upload.items.some(item => item.status === "uploading");
  const offerDraftRestart = !editLocked && (draftRejected || upload.items.some(item => item.status === "failed"));

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (activeSubmission.current || !upload.draftId || draftRejected || (!requestSnapshot.current && !canSubmit)) return;
    const controller = new AbortController();
    activeSubmission.current = controller;
    const snapshot = requestSnapshot.current ??= {
      draftId: upload.draftId, clientRequestId: newRequestId(),
      ...(role.data ? { targetRoleText: role.data } : {}),
    };
    setSubmitState("submitting");
    setErrorMessage(undefined);
    try {
      const result = await client.createResumeProfileSession(snapshot, controller.signal);
      if (controller.signal.aborted) return;
      if (onCreated) onCreated(result.conversationId);
      else router.replace(resumeAnalysisConversationHref(result.conversationId));
    } catch (error) {
      if (controller.signal.aborted) return;
      if (isAssistantClientError(error) && error.status === 401) {
        invalidate();
        return;
      }
      if (isAssistantClientError(error) && [400, 403, 404, 409, 410].includes(error.status)) {
        requestSnapshot.current = null;
        const restart = error.status === 410 || error.status === 404
          || ["DRAFT_NOT_OPEN", "DRAFT_CONTENT_INVALID"].includes(error.code);
        setDraftRejected(restart);
        setSubmitState("ready");
        setErrorMessage(error.status === 403 ? "权限不足，无法开始简历分析。"
          : restart ? "上传草稿已不可用，请重新开始上传。"
            : "无法提交分析，请检查简历与岗位内容。");
        return;
      }
      setSubmitState("unknown");
      setErrorMessage("暂未确认会话是否已创建，可安全重试。");
    } finally {
      if (activeSubmission.current === controller) activeSubmission.current = null;
    }
  };

  return (
    <form aria-label={assistant.name} className="assistant-setup-panel resume-analysis-setup" onSubmit={submit}>
      <header className="assistant-setup-intro">
        <span className="assistant-setup-mark"><FileText aria-hidden size={22} /></span>
        <div><h1>{assistant.name}</h1><p>{assistant.summary}</p></div>
      </header>

      {upload.draft.kind === "error" ? <div className="assistant-error-stack">
        <InlineError message={upload.draft.message} />
        <button className="assistant-secondary-button" onClick={upload.retryDraft} type="button">
          <RefreshCw aria-hidden size={14} />重试准备上传
        </button>
      </div> : null}
      {upload.validationError || errorMessage ? <InlineError message={errorMessage ?? upload.validationError!} /> : null}

      <section className="assistant-upload-section" aria-labelledby="resume-analysis-file-title">
        <div className="assistant-upload-heading">
          <div><strong id="resume-analysis-file-title">候选人简历</strong><small>1 份 PDF 或 DOCX，最大 10 MiB</small></div>
        </div>
        <label className="assistant-upload-button">
          <Upload aria-hidden size={15} />上传简历
          <input
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            aria-label="上传简历"
            disabled={editLocked || draftRejected || upload.draft.kind !== "ready" || upload.items.length > 0}
            onChange={event => {
              upload.addFiles("resume", Array.from(event.currentTarget.files ?? []));
              event.currentTarget.value = "";
            }}
            type="file"
          />
        </label>
        <AssistantDraftFileList items={upload.items} upload={upload} disabled={editLocked || draftUploading || draftRejected} />
        {offerDraftRestart ? <button className="assistant-secondary-button resume-draft-restart"
          disabled={draftUploading} onClick={() => {
            upload.restartDraft();
            setDraftRejected(false);
            setErrorMessage(undefined);
          }} type="button">重新开始上传</button> : null}
      </section>

      <section className="assistant-upload-section">
        <div className="assistant-upload-heading">
          <div><label htmlFor="resume-analysis-target-role"><strong>目标岗位（选填）</strong></label>
            <small>填写岗位名称或职责，可查看与简历事实相关的匹配点。</small></div>
        </div>
        <textarea
          className="assistant-jd-text"
          disabled={editLocked}
          id="resume-analysis-target-role"
          maxLength={targetRoleSchema.unwrap().maxLength ?? undefined}
          onChange={event => setTargetRoleText(event.target.value)}
          placeholder="例如：应用开发工程师，负责业务系统和数据接口开发"
          rows={4}
          value={targetRoleText}
        />
      </section>

      <footer className="assistant-setup-footer">
        <span aria-live="polite" className="assistant-upload-progress">
          {upload.counts.ready === 1 ? "简历已就绪"
            : draftUploading ? "正在上传…" : upload.items.length === 0 ? "尚未选择文件" : ""}
        </span>
        <div>
          <Link className="assistant-secondary-button" href="/assistants">返回广场</Link>
          <button className="assistant-primary-button"
            disabled={submitState === "submitting" || draftRejected || (submitState === "ready" && !canSubmit)} type="submit">
            {submitState === "submitting" ? "正在提交…" : submitState === "unknown" ? "重试提交" : "开始分析"}
          </button>
        </div>
      </footer>
    </form>
  );
}
