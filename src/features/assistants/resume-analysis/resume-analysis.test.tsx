
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { AuthProvider, useAuth } from "@/providers/auth-provider";

import { AssistantClientError, type AssistantClient } from "../api/assistant-client";
import type { AssistantDefinition, ResumeProfileSession } from "../contracts/generated";
import { AssistantPlaza } from "../components/assistant-plaza";
import { ResumeAnalysisSetupForm } from "./setup-form";
import { ResumeAnalysisSession } from "./session-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const assistant: AssistantDefinition = {
  id: "resume-analysis", version: 1, name: "单份简历分析", summary: "生成可核验的候选人画像",
  icon: "file-text", tags: ["HR", "候选人画像"], status: "published", runtime: "dsi-native",
  requiredSkills: [], allowedOptionalCapabilities: [], setupProfile: "resume-analysis-v1",
  resultRenderer: "resume-analysis-v1", modelPolicy: "hr-resume-profile-v1", retentionDays: 30,
};
const screening: AssistantDefinition = {
  ...assistant, id: "resume-screening", name: "简历筛选助手", requiredSkills: ["resume-screening"],
};
const draftId = "05000000-0000-4000-8000-000000000001";
const conversationId = "05000000-0000-4000-8000-000000000002";
const profileId = "05000000-0000-4000-8000-000000000003";
const attachment = {
  fileId: "05000000-0000-4000-8000-000000000004", role: "resume" as const,
  name: "合成简历.pdf", contentType: "application/pdf" as const, sizeBytes: 2_048,
};
const pending: ResumeProfileSession = { profileId, conversationId, attachment, status: "waiting_for_parse" };
const completed: ResumeProfileSession = {
  ...pending, status: "completed",
  profile: {
    schemaVersion: 1,
    summaryFactIds: ["skill-1"], tags: [{ category: "skill", name: "TypeScript", factIds: ["skill-1"] }],
    facts: [{ factId: "skill-1", kind: "skill", name: "TypeScript",
      evidenceRefs: [{ blockId: "block-1", location: { kind: "page", pageNumber: 2 }, quote: "熟悉 TypeScript" }] }],
  },
  jobFit: { matchedFactIds: ["skill-1"], reviewFactIds: [] },
};

function client(overrides: Partial<AssistantClient> = {}): AssistantClient {
  return {
    listAssistants: vi.fn().mockResolvedValue([screening, assistant]), getAssistant: vi.fn(),
    createUploadDraft: vi.fn().mockResolvedValue({ reused: false, draft: { draftId, assistantId: assistant.id,
      status: "open", expiresAt: "2030-01-01T00:00:00Z" } }),
    uploadDraftFile: vi.fn().mockResolvedValue(attachment),
    removeDraftFile: vi.fn().mockResolvedValue(undefined),
    createAssistantConversation: vi.fn(),
    createResumeProfileSession: vi.fn().mockResolvedValue({ ...pending, reused: false }),
    getResumeProfileSession: vi.fn().mockResolvedValue(completed),
    ...overrides,
  };
}

function auth(node: React.ReactNode) {
  return <AuthProvider client={{
    getAuthStatus: vi.fn().mockResolvedValue({ enabled: true, user: { id: "u1", displayName: "管理员" } }),
    login: vi.fn(), loginDemo: vi.fn(), logout: vi.fn(),
  }}>{node}</AuthProvider>;
}

function AuthStatus() {
  return <output aria-label="auth-status">{useAuth().status}</output>;
}

const resume = () => new File(["%PDF-1.7"], attachment.name, { type: "application/pdf" });

async function choose(files: File[]) {
  const input = screen.getByLabelText("上传简历");
  await waitFor(() => expect(input).toBeEnabled());
  fireEvent.change(input, { target: { files } });
}

describe("单份简历分析", () => {
  it("shows both published cards in the assistant plaza", async () => {
    render(auth(<AssistantPlaza client={client()} />));
    expect(await screen.findByRole("link", { name: /单份简历分析/ })).toHaveAttribute("href", "/assistants/resume-analysis");
    expect(screen.getByRole("link", { name: /简历筛选助手/ })).toHaveAttribute("href", "/assistants/resume-screening");
  });

  it("limits files to a single resume and submits without a role exactly once", async () => {
    const onCreated = vi.fn();
    const api = client();
    render(auth(<ResumeAnalysisSetupForm assistant={assistant} client={api} onCreated={onCreated} />));
    expect(screen.getByText("1 份 PDF 或 DOCX，最大 10 MiB")).toBeInTheDocument();
    await choose([resume(), resume()]);
    expect(screen.getByRole("alert")).toHaveTextContent("只可上传 1 份简历");
    expect(api.uploadDraftFile).not.toHaveBeenCalled();
    await choose([resume()]);
    const submit = screen.getByRole("button", { name: "开始分析" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    fireEvent.click(submit);
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(conversationId));
    expect(api.createResumeProfileSession).toHaveBeenCalledTimes(1);
    const [input] = vi.mocked(api.createResumeProfileSession).mock.calls[0];
    expect(input).toEqual({ draftId, clientRequestId: expect.any(String) });
  });

  it("starts a fresh draft when a file upload may have committed without a receipt", async () => {
    const freshDraftId = "05000000-0000-4000-8000-000000000005";
    const createDraft = vi.fn<AssistantClient["createUploadDraft"]>().mockImplementation(async () => {
      const id = createDraft.mock.calls.length === 1 ? draftId : freshDraftId;
      return { reused: false, draft: { draftId: id, assistantId: assistant.id, status: "open", expiresAt: "2030-01-01T00:00:00Z" } };
    });
    const upload = vi.fn().mockRejectedValueOnce(new Error("upload receipt lost")).mockResolvedValueOnce(attachment);
    const onCreated = vi.fn();
    const api = client({ createUploadDraft: createDraft, uploadDraftFile: upload });
    render(auth(<ResumeAnalysisSetupForm assistant={assistant} client={api} onCreated={onCreated} />));
    await choose([resume()]);
    fireEvent.click(await screen.findByRole("button", { name: "重新开始上传" }));
    await choose([resume()]);
    await waitFor(() => expect(screen.getByRole("button", { name: "开始分析" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "开始分析" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(conversationId));
    expect(createDraft.mock.calls[0][1]).not.toEqual(createDraft.mock.calls[1][1]);
    expect(upload.mock.calls.map(call => call[0])).toEqual([draftId, freshDraftId]);
    expect(vi.mocked(api.createResumeProfileSession).mock.calls[0][0].draftId).toEqual(freshDraftId);
  });

  it("reuses the request key and role text after an unknown result", async () => {
    const submit = vi.fn().mockRejectedValueOnce(new Error("network failed"))
      .mockResolvedValueOnce({ profileId, conversationId, status: "waiting_for_parse", reused: true });
    const onCreated = vi.fn();
    render(auth(<ResumeAnalysisSetupForm assistant={assistant} client={client({ createResumeProfileSession: submit })} onCreated={onCreated} />));
    await choose([resume()]);
    fireEvent.change(screen.getByLabelText("目标岗位（选填）"), { target: { value: "  应用开发工程师  " } });
    const button = screen.getByRole("button", { name: "开始分析" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    fireEvent.click(await screen.findByRole("button", { name: "重试提交" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(conversationId));
    expect(submit.mock.calls[1][0]).toEqual(submit.mock.calls[0][0]);
    expect(submit.mock.calls[0][0].targetRoleText).toBe("应用开发工程师");
  });

  it("restores a pending session, polls until completed, and displays tags and expandable evidence", async () => {
    const api = client({ getResumeProfileSession: vi.fn().mockResolvedValueOnce(pending).mockResolvedValue(completed) });
    const mounted = render(auth(<ResumeAnalysisSession client={api} conversationId={conversationId} title="候选画像" pollIntervalMs={20} />));
    expect(await screen.findByText("等待解析")).toBeInTheDocument();
    await screen.findByRole("heading", { name: "画像摘要" });
    expect(screen.getByRole("heading", { name: "候选标签" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "匹配点" })).toBeInTheDocument();
    const summary = screen.getByText(/查看证据/);
    expect(summary.closest("details")).not.toHaveAttribute("open");
    fireEvent.click(summary);
    expect(screen.getByText("第 2 页")).toBeInTheDocument();
    expect(screen.getByText("熟悉 TypeScript")).toBeInTheDocument();
    expect(screen.queryByText(/总分|推荐分档|导出 CSV/)).not.toBeInTheDocument();
    mounted.unmount();
    render(auth(<ResumeAnalysisSession client={api} conversationId={conversationId} title="候选画像" />));
    expect(await screen.findByRole("heading", { name: "画像摘要" })).toBeInTheDocument();
  });

  it("offers a clean upload after analysis failure and ends auth on a 401", async () => {
    const failed = client({
      getResumeProfileSession: vi.fn().mockResolvedValue({ ...pending, status: "failed", errorCode: "DOCUMENT_OCR_REQUIRED" }),
    });
    const mounted = render(auth(<ResumeAnalysisSession client={failed} conversationId={conversationId} title="候选画像" />));
    expect(await screen.findByText(/暂不支持扫描件/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "重新上传简历" })).toHaveAttribute("href", "/assistants/resume-analysis");
    mounted.unmount();
    const unavailable = client({ getResumeProfileSession: vi.fn().mockRejectedValue(new AssistantClientError(401, "AUTH_REQUIRED", "login")) });
    render(auth(<><AuthStatus /><ResumeAnalysisSession client={unavailable} conversationId={conversationId} title="候选画像" /></>));
    await waitFor(() => expect(screen.getByLabelText("auth-status")).toHaveTextContent("anonymous"));
  });
});
