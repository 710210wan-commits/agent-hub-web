
import { randomUUID } from "node:crypto";

export const resumeAnalysisPreviewEnabled = process.env.CANONICAL_RESUME_ANALYSIS_PREVIEW === "1";
export const resumeAnalysisAssistant = {
  id: "resume-analysis", version: 1, name: "单份简历分析",
  summary: "从一份电子简历生成可核验的候选人画像和标签",
  icon: "file-text", tags: ["HR", "候选人画像"], status: "published", runtime: "dsi-native",
  requiredSkills: [], allowedOptionalCapabilities: [], setupProfile: "resume-analysis-v1",
  resultRenderer: "resume-analysis-v1", modelPolicy: "hr-resume-profile-v1", retentionDays: 30,
};

const assistantPath = "/api/assistants/resume-analysis";
const sessionsPath = assistantPath + "/profile-sessions";

function cite(attachment, ordinal, quote) {
  return [{ blockId: "fixture-" + ordinal, quote, location: attachment.contentType === "application/pdf"
    ? { kind: "page", pageNumber: 1 } : { kind: "paragraph", ordinal } }];
}

function sampleProfile(attachment) {
  return {
    schemaVersion: 1,
    summaryFactIds: ["project", "typescript", "education"],
    facts: [
      { factId: "project", kind: "experience", participation: "project", title: "排班管理系统",
        responsibilities: ["负责排班编辑页与接口联调"], outcomes: ["完成冲突校验及接口测试"],
        evidenceRefs: cite(attachment, 3, "项目：排班管理系统。负责排班编辑页与接口联调，完成冲突校验及接口测试。") },
      { factId: "typescript", kind: "skill", name: "TypeScript", evidenceRefs: cite(attachment, 2, "掌握 TypeScript 和 PostgreSQL。") },
      { factId: "postgres", kind: "skill", name: "PostgreSQL", evidenceRefs: cite(attachment, 2, "掌握 TypeScript 和 PostgreSQL。") },
      { factId: "education", kind: "education", institution: "星桥示例学院", major: "软件工程", degree: "本科",
        evidenceRefs: cite(attachment, 1, "星桥示例学院 · 软件工程 · 本科") },
    ],
    tags: [
      { category: "education", name: "软件工程", factIds: ["education"] },
      { category: "skill", name: "TypeScript", factIds: ["typescript"] },
      { category: "skill", name: "PostgreSQL", factIds: ["postgres"] },
      { category: "project", name: "排班管理系统", factIds: ["project"] },
    ],
  };
}

export async function handleResumeAnalysisPreview(input, drafts) {
  const { request, response, url, userKey, sendJson, sendError } = input;
  const path = url.pathname;
  if (request.method === "GET" && path === assistantPath) {
    sendJson(response, 200, { assistant: resumeAnalysisAssistant });
    return true;
  }

  const conversations = input.conversations.get(userKey);
  if (request.method === "POST" && path === sessionsPath) {
    const body = await input.readJson(request);
    const normalized = JSON.stringify([body.draftId, body.targetRoleText?.trim() ?? ""]);
    const existing = [...conversations.values()].find(item => item.createRequestId === body.clientRequestId);
    if (existing) {
      if (existing.preview?.normalized !== normalized) sendError(response, 409, "IDEMPOTENCY_CONFLICT");
      else sendJson(response, 200, receipt(existing, true));
      return true;
    }
    const draft = drafts.get(body.draftId);
    if (!draft || draft.owner !== userKey || draft.assistantId !== "resume-analysis" || draft.status !== "open" ||
      draft.files.length !== 1 || draft.files[0].role !== "resume") {
      sendError(response, 409, "DRAFT_CONTENT_INVALID");
      return true;
    }
    const item = input.createConversationRecord(randomUUID(), "单份简历分析");
    Object.assign(item.metadata, { assistantId: "resume-analysis", assistantVersion: 1, assistantConfig: resumeAnalysisAssistant });
    item.createRequestId = body.clientRequestId;
    item.preview = {
      profileId: randomUUID(), attachment: draft.files[0], normalized, startedAt: Date.now(),
      withRole: Boolean(body.targetRoleText?.trim()),
    };
    draft.status = "committed";
    conversations.set(item.metadata.conversationId, item);
    sendJson(response, 201, receipt(item, false));
    return true;
  }

  if (request.method === "GET" && path.startsWith(sessionsPath + "/")) {
    const item = conversations.get(path.slice(sessionsPath.length + 1));
    if (!item?.preview) { sendError(response, 404, "RESUME_PROFILE_SESSION_NOT_FOUND"); return true; }
    const snapshot = receipt(item, false);
    const { conversationId, profileId, status } = snapshot;
    const { attachment, withRole } = item.preview;
    sendJson(response, 200, {
      conversationId, profileId, status, attachment,
      ...(status === "completed" ? {
        profile: sampleProfile(attachment),
        ...(withRole ? { jobFit: { matchedFactIds: ["project", "typescript"], reviewFactIds: ["postgres"] } } : {}),
      } : {}),
    });
    return true;
  }

  return false;
}

function receipt(item, reused) {
  const elapsed = Date.now() - item.preview.startedAt;
  const status = elapsed < 2_500 ? "waiting_for_parse" : elapsed < 5_000 ? "parsing"
    : elapsed < 7_500 ? "analyzing" : "completed";
  return { conversationId: item.metadata.conversationId, profileId: item.preview.profileId, status, reused };
}
