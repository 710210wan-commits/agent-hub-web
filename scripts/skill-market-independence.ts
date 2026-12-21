export interface SkillMarketSource {
  path: string;
  source: string;
}

export interface SkillMarketIndependenceViolation {
  path: string;
  rule: string;
}

const LEGACY_SKILLS_API_PATTERN = /(?:^|["'`])\/api\/skills(?:[/?"'`]|$)/m;
const RULES = [
  { pattern: /\/api\/work-(?:agent|skills)\b/, rule: "retired Work proxy dependency" },
  { pattern: /loadProjectSkillCatalog|skillCatalog\.server/m, rule: "legacy filesystem catalog dependency" },
  { pattern: /DSI-agent-loop|projects_new/m, rule: "backend or legacy repository source dependency" },
  { pattern: /NEXT_PUBLIC_LEGACY_FRONTEND_URL/m, rule: "legacy frontend runtime dependency" },
] as const;

export function findSkillMarketIndependenceViolations(
  sources: readonly SkillMarketSource[],
): SkillMarketIndependenceViolation[] {
  return sources.flatMap(({ path, source }) => [
    ...(LEGACY_SKILLS_API_PATTERN.test(source)
      ? [{ path, rule: "legacy /api/skills dependency" }]
      : []),
    ...RULES
      .filter(({ pattern }) => pattern.test(source))
      .map(({ rule }) => ({ path, rule })),
  ]);
}
