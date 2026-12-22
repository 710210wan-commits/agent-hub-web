import { createHmac, timingSafeEqual } from "node:crypto";
import { describe, expect, it } from "vitest";

import {
  SKILL_MARKET_PRINCIPAL_HEADERS,
  createSkillMarketPrincipalHeaders,
  resolveSkillMarketPrincipalConfig,
} from "./skill-market-principal";

const secret = "phase-one-test-gateway-secret-with-32-characters";
const env = {
  SKILL_MARKET_GATEWAY_HMAC_SECRET: secret,
};
const timestamp = Date.parse("2026-10-09T08:00:00.000Z");
const request = {
  method: "POST",
  originalUrl: "/api/skill-market/submissions/sub-1/review",
  timestamp,
  sessionId: "synthetic-session",
};

describe("resolveSkillMarketPrincipalConfig", () => {
  it("needs only the gateway secret, never an operator role or identity", () => {
    expect(resolveSkillMarketPrincipalConfig({
      ...env, SKILL_MARKET_PRINCIPAL_ID: "old", SKILL_MARKET_PRINCIPAL_ROLES: "admin",
    })).toEqual({ secret });
  });

  it.each([undefined, "", "too-short", secret + "\n"])("fails closed for invalid secrets", (value) => {
    expect(() => resolveSkillMarketPrincipalConfig({ SKILL_MARKET_GATEWAY_HMAC_SECRET: value })).toThrowError(
      expect.objectContaining({ code: "SKILL_MARKET_PRINCIPAL_CONFIG_INVALID" }),
    );
  });

  it("does not accept public lookalikes", () => {
    expect(() =>
      resolveSkillMarketPrincipalConfig({
        NEXT_PUBLIC_SKILL_MARKET_GATEWAY_HMAC_SECRET: secret,
        NEXT_PUBLIC_SKILL_MARKET_PRINCIPAL_ID: "attacker",
        NEXT_PUBLIC_SKILL_MARKET_PRINCIPAL_ROLES: "admin",
      }),
    ).toThrowError(expect.objectContaining({
      code: "SKILL_MARKET_PRINCIPAL_CONFIG_INVALID",
    }));
  });
});

describe("createSkillMarketPrincipalHeaders", () => {
  it("matches the backend fixed skill-market-gateway-v2 vector", () => {
    const headers = createSkillMarketPrincipalHeaders(request, env);

    expect(headers.get(SKILL_MARKET_PRINCIPAL_HEADERS.signature)).toBe(
      "5708d2b116ffb5def2025ec08f099db1a379f6f3a63d280eb447a09476634861",
    );
    expect(headers.get(SKILL_MARKET_PRINCIPAL_HEADERS.timestamp)).toBe(String(timestamp));
    expect([...headers.keys()].sort()).toEqual(["x-skill-principal-signature", "x-skill-principal-timestamp"]);
    expect(verifyLikeBackend(headers, request, secret, timestamp)).toBe(true);
  });

  it("signs the final method and originalUrl including query order", () => {
    const finalRequest = {
      sessionId: request.sessionId,
      method: "get",
      originalUrl: "/api/skill-market/creator/tools?scenarioId=daily&maxRiskLevel=medium",
      timestamp,
    };
    const headers = createSkillMarketPrincipalHeaders(finalRequest, env);

    expect(verifyLikeBackend(headers, { ...finalRequest, method: "GET" }, secret, timestamp)).toBe(true);
    expect(
      verifyLikeBackend(headers, { ...finalRequest, method: "POST" }, secret, timestamp),
    ).toBe(false);
    expect(
      verifyLikeBackend(
        headers,
        { ...finalRequest, originalUrl: "/api/skill-market/creator/tools?maxRiskLevel=medium&scenarioId=daily" },
        secret,
        timestamp,
      ),
    ).toBe(false);
  });

  it("rejects an expired timestamp and a different session", () => {
    const headers = createSkillMarketPrincipalHeaders(request, env);
    expect(verifyLikeBackend(headers, request, secret, timestamp + 5 * 60_000 + 1)).toBe(false);

    expect(verifyLikeBackend(headers, { ...request, sessionId: "other" }, secret, timestamp)).toBe(false);
  });

  it.each([
    ["TRACE", "/api/skill-market/catalog"],
    ["GET", "https://attacker.example.test/api/skill-market/catalog"],
    ["GET", "/api/skill-market/catalog#fragment"],
    ["GET", "/api/skills"],
  ])("rejects an unsafe signing input: %s %s", (method, originalUrl) => {
    expect(() =>
      createSkillMarketPrincipalHeaders({ ...request, method, originalUrl, timestamp }, env),
    ).toThrowError(expect.objectContaining({ code: "SKILL_MARKET_SIGNING_INPUT_INVALID" }));
  });

  it("does not include the Secret or canonical signing text in errors", () => {
    let caught: unknown;
    try {
      createSkillMarketPrincipalHeaders(request, {
        ...env,
        SKILL_MARKET_GATEWAY_HMAC_SECRET: "short",
      });
    } catch (error) {
      caught = error;
    }
    expect(String(caught)).not.toContain("short");
    expect(String(caught)).not.toContain("skill-market-gateway-v2");
    expect(String(caught)).not.toContain(request.originalUrl);
  });
});

function verifyLikeBackend(
  headers: Headers,
  signedRequest: { method: string; originalUrl: string; timestamp: number; sessionId: string },
  gatewaySecret: string,
  now: number,
): boolean {
  const suppliedTimestamp = Number(headers.get(SKILL_MARKET_PRINCIPAL_HEADERS.timestamp));
  if (!Number.isSafeInteger(suppliedTimestamp) || Math.abs(now - suppliedTimestamp) > 5 * 60_000) {
    return false;
  }
  const canonical = [
    "skill-market-gateway-v2",
    signedRequest.method.toUpperCase(),
    signedRequest.originalUrl,
    String(signedRequest.timestamp),
    signedRequest.sessionId,
  ].join("\n");
  const expected = createHmac("sha256", gatewaySecret).update(canonical).digest();
  const suppliedText = headers.get(SKILL_MARKET_PRINCIPAL_HEADERS.signature) ?? "";
  if (!/^[a-f0-9]{64}$/.test(suppliedText)) return false;
  const supplied = Buffer.from(suppliedText, "hex");
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
