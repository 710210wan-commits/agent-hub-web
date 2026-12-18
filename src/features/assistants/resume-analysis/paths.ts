
export const RESUME_ANALYSIS_ID = "resume-analysis";
export const RESUME_ANALYSIS_SETUP_PATH = "/assistants/resume-analysis";

export function resumeAnalysisConversationHref(conversationId: string): string {
  return `/chat?mode=1&assistant=${RESUME_ANALYSIS_ID}&conversation=${encodeURIComponent(conversationId)}`;
}
