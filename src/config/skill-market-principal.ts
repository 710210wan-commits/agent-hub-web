import { createHmac } from "node:crypto";

export const SKILL_MARKET_PRINCIPAL_HEADERS = {
  signature: "x-skill-principal-signature",
  timestamp: "x-skill-principal-timestamp",
} as const;

export type SkillMarketPrincipalErrorCode =
  | "SKILL_MARKET_PRINCIPAL_CONFIG_INVALID"
  | "SKILL_MARKET_SIGNING_INPUT_INVALID";

export class SkillMarketPrincipalError extends Error {
  constructor(
    readonly code: SkillMarketPrincipalErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SkillMarketPrincipalError";
  }
}

export interface SkillMarketSigningInput {
  method: string;
  originalUrl: string;
  timestamp?: number;
  sessionId: string;
}

const ALLOWED_METHODS = new Set(["DELETE", "GET", "POST", "PUT"]);
const SAFE_URL_ORIGIN = "https://skill-market-signing.local";
const SESSION_ID = /^[A-Za-z0-9_-]{1,256}$/;
export const SESSION_COOKIE = "dsi_app_session";

export function resolveSkillMarketPrincipalConfig(
  env: Readonly<Record<string, string | undefined>>,
): { secret: string } {
  const secret = env.SKILL_MARKET_GATEWAY_HMAC_SECRET;
  if (!secret || secret.length < 32 || /[\u0000-\u001f\u007f]/.test(secret)) {
    throw principalConfigError();
  }
  return { secret };
}

// Match DSI's uniqueCookie policy. Never pick the first of repeated credentials.
export function readSkillSessionId(header: string | null): string | undefined {
  let sessionId: string | undefined;
  for (const part of header?.split(";") ?? []) {
    const separator = part.indexOf("=");
    if ((separator < 0 ? part : part.slice(0, separator)).trim() !== SESSION_COOKIE) continue;
    if (separator < 0 || sessionId !== undefined) return undefined;
    try {
      sessionId = decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return undefined;
    }
  }
  return sessionId && SESSION_ID.test(sessionId) ? sessionId : undefined;
}

export function createSkillMarketPrincipalHeaders(
  input: SkillMarketSigningInput,
  env: Readonly<Record<string, string | undefined>>,
): Headers {
  const method = input.method.toUpperCase();
  const originalUrl = validateOriginalUrl(input.originalUrl);
  const timestamp = input.timestamp ?? Date.now();
  if (!ALLOWED_METHODS.has(method) || !Number.isSafeInteger(timestamp) || timestamp <= 0 ||
      !input.sessionId || !SESSION_ID.test(input.sessionId)) {
    throw signingInputError();
  }

  const { secret } = resolveSkillMarketPrincipalConfig(env);
  const canonical = [
    "skill-market-gateway-v2", method, originalUrl, String(timestamp), input.sessionId,
  ].join("\n");
  const signature = createHmac("sha256", secret).update(canonical).digest("hex");
  return new Headers({
    [SKILL_MARKET_PRINCIPAL_HEADERS.signature]: signature,
    [SKILL_MARKET_PRINCIPAL_HEADERS.timestamp]: String(timestamp),
  });
}

function validateOriginalUrl(value: string): string {
  if (
    typeof value !== "string" ||
    !value.startsWith("/api/skill-market/") ||
    /[\\#\u0000-\u001f\u007f]/.test(value)
  ) {
    throw signingInputError();
  }
  let parsed: URL;
  try {
    parsed = new URL(value, SAFE_URL_ORIGIN);
  } catch {
    throw signingInputError();
  }
  if (
    parsed.origin !== SAFE_URL_ORIGIN ||
    `${parsed.pathname}${parsed.search}` !== value
  ) {
    throw signingInputError();
  }
  return value;
}

function principalConfigError(): SkillMarketPrincipalError {
  return new SkillMarketPrincipalError(
    "SKILL_MARKET_PRINCIPAL_CONFIG_INVALID",
    "Skill Market 网关签名配置缺失或无效",
  );
}

function signingInputError(): SkillMarketPrincipalError {
  return new SkillMarketPrincipalError(
    "SKILL_MARKET_SIGNING_INPUT_INVALID",
    "Skill Market 签名请求无效",
  );
}
