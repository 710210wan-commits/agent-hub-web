import { strict as assert } from "node:assert";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { chromium, type APIRequestContext, type BrowserContext } from "@playwright/test";

interface ManagedProcess {
  child: ChildProcess;
  label: string;
  logs: string[];
}

const backendPort = Number(process.env.SKILL_MARKET_PARALLEL_API_PORT ?? "3301");
const legacyPort = Number(process.env.SKILL_MARKET_PARALLEL_LEGACY_PORT ?? "5300");
const frontendPort = Number(process.env.SKILL_MARKET_PARALLEL_FRONTEND_PORT ?? "3300");
const backendOrigin = `http://127.0.0.1:${backendPort}`;
const legacyOrigin = `http://127.0.0.1:${legacyPort}`;
const frontendOrigin = `http://127.0.0.1:${frontendPort}`;
const sharedSecret = "k07-parallel-run-only-secret-32-bytes";
const dsiRoot = requiredPath("DSI_AGENT_LOOP_ROOT");
const frontendRoot = process.cwd();
const processes: ManagedProcess[] = [];

async function main(): Promise<void> {
  const username = process.env.SKILL_MARKET_PARALLEL_USERNAME;
  const password = process.env.SKILL_MARKET_PARALLEL_PASSWORD;
  if (!username || !password) throw new Error("Set SKILL_MARKET_PARALLEL_USERNAME and SKILL_MARKET_PARALLEL_PASSWORD for the isolated DSI backend.");
  await requireBuild(path.join(dsiRoot, "api", "dist", "index.js"), "DSI API");
  await requireBuild(path.join(dsiRoot, "dist", "server.js"), "legacy frontend server");
  await requireBuild(path.join(dsiRoot, ".next", "BUILD_ID"), "legacy frontend");
  await requireBuild(path.join(frontendRoot, ".next", "BUILD_ID"), "new frontend");

  const browser = await chromium.launch({ channel: "chrome" });
  const context = await browser.newContext();
  let signedIn = false;
  try {
    startBackend();
    let legacy = startLegacy();
    const frontend = startFrontend();
    await Promise.all([
      waitFor(`${backendOrigin}/health`, "backend"),
      waitFor(`${legacyOrigin}/`, "legacy frontend"),
      waitFor(`${frontendOrigin}/skills?mode=1`, "new frontend"),
    ]);

    // The three loopback origins share a host. Exercise both BFFs with one real DSI login.
    const login = await context.request.post(`${backendOrigin}/auth/login`, {
      data: { username, password }, headers: { origin: backendOrigin }, maxRedirects: 0,
    });
    assert.equal(login.status(), 200, "Isolated DSI login failed");
    signedIn = true;
    const initialLegacyCatalog = await catalog(context.request, `${legacyOrigin}/api/skill-market/catalog`);
    const initialFrontendCatalog = await catalog(context.request, `${frontendOrigin}/api/skill-market/catalog?mode=daily`);
    assert.deepEqual(catalogIdentity(initialFrontendCatalog), catalogIdentity(initialLegacyCatalog));
    const networkEvidence = await verifyFrontendNetworkBoundaries(context);

    await stop(legacy);
    processes.splice(processes.indexOf(legacy), 1);
    const afterLegacyStop = await catalog(context.request, `${frontendOrigin}/api/skill-market/catalog?mode=daily`);
    assert.deepEqual(catalogIdentity(afterLegacyStop), catalogIdentity(initialFrontendCatalog));

    legacy = startLegacy();
    await waitFor(`${legacyOrigin}/`, "restarted legacy frontend");
    await stop(frontend);
    processes.splice(processes.indexOf(frontend), 1);
    const afterFrontendStop = await catalog(context.request, `${legacyOrigin}/api/skill-market/catalog`);
    assert.deepEqual(catalogIdentity(afterFrontendStop), catalogIdentity(initialLegacyCatalog));

    const evidence = {
      checkedAt: new Date().toISOString(),
      versions: {
        backend: gitState(dsiRoot),
        legacyFrontend: {
          ...gitState(dsiRoot),
          buildId: await buildId(path.join(dsiRoot, ".next", "BUILD_ID")),
        },
        newFrontend: {
          ...gitState(frontendRoot),
          buildId: await buildId(path.join(frontendRoot, ".next", "BUILD_ID")),
        },
      },
      origins: { backendOrigin, frontendOrigin, legacyOrigin },
      catalog: catalogIdentity(initialFrontendCatalog),
      isolation: {
        newFrontendAfterLegacyStop: true,
        legacyFrontendAfterNewFrontendStop: true,
        legacyFrontendRoutes: networkEvidence.legacyRoutes,
        newFrontendRequests: networkEvidence.newFrontendRequests,
      },
      result: "passed",
    };
    const outputPath = process.env.SKILL_MARKET_PARALLEL_EVIDENCE_PATH?.trim();
    if (outputPath) {
      const absolute = path.resolve(outputPath);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
    }
    console.log(JSON.stringify(evidence, null, 2));
  } finally {
    try {
      if (signedIn) {
        const logout = await context.request.post(`${backendOrigin}/auth/logout`, {
          headers: { origin: backendOrigin }, maxRedirects: 0,
        });
        assert.equal(logout.status(), 200, "Isolated DSI logout failed");
      }
    } finally {
      await Promise.allSettled([browser.close(), ...[...processes].reverse().map(stop)]);
    }
  }
}

function startBackend(): ManagedProcess {
  return start("backend", process.execPath, ["dist/index.js"], path.join(dsiRoot, "api"), {
    API_HOST: "127.0.0.1",
    DSI_SESSION_COOKIE_SECURE: "false",
    DSI_SESSION_COOKIE_PATH: "/",
    API_PORT: String(backendPort),
    NODE_ENV: "production",
    SKILL_MARKET_GATEWAY_HMAC_SECRET: sharedSecret,
  });
}

function startLegacy(): ManagedProcess {
  return start("legacy", process.execPath, ["dist/server.js"], dsiRoot, {
    API_URL: backendOrigin,
    COZE_PROJECT_ENV: "PROD",
    HOSTNAME: "127.0.0.1",
    NODE_ENV: "production",
    PORT: String(legacyPort),
    SKILL_MARKET_GATEWAY_HMAC_SECRET: sharedSecret,
  });
}

function startFrontend(): ManagedProcess {
  return start("frontend", process.execPath, [
    path.join(frontendRoot, "node_modules", "next", "dist", "bin", "next"),
    "start", "--hostname", "127.0.0.1", "--port", String(frontendPort),
  ], frontendRoot, {
    AGENT_API_ORIGIN: backendOrigin,
    NEXT_PUBLIC_AGENT_API_BASE: "/agent-api",
    NEXT_PUBLIC_CHAT_TRANSPORT: "projects-new",
    NEXT_PUBLIC_LEGACY_FRONTEND_URL: legacyOrigin,
    NODE_ENV: "production",
    SKILL_MARKET_BFF_TIMEOUT_MS: "30000",
    SKILL_MARKET_DAILY_ORIGIN: backendOrigin,
    SKILL_MARKET_GATEWAY_HMAC_SECRET: sharedSecret,
  });
}

function start(label: string, command: string, args: string[], cwd: string, environment: NodeJS.ProcessEnv): ManagedProcess {
  const logs: string[] = [];
  const env = { ...process.env, ...environment };
  delete env.SKILL_MARKET_PARALLEL_USERNAME;
  delete env.SKILL_MARKET_PARALLEL_PASSWORD;
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk: Buffer) => {
      logs.push(chunk.toString());
      if (logs.length > 80) logs.shift();
    });
  }
  const managed = { child, label, logs };
  processes.push(managed);
  return managed;
}

async function stop(process: ManagedProcess): Promise<void> {
  if (process.child.exitCode !== null || process.child.killed) return;
  process.child.kill("SIGTERM");
  await Promise.race([
    new Promise<void>((resolve) => process.child.once("exit", () => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
  ]);
  if (process.child.exitCode === null) process.child.kill("SIGKILL");
}

async function waitFor(url: string, label: string): Promise<void> {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { redirect: "manual" });
      if (response.ok) return;
    } catch {
      // The process is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const logs = processes.find((item) => item.label.startsWith(label.split(" ")[0]))?.logs.join("") ?? "";
  throw new Error(`${label} did not become ready at ${url}.\n${logs}`);
}

async function catalog(request: APIRequestContext, url: string): Promise<Record<string, unknown>> {
  const response = await request.get(url, { headers: { accept: "application/json" }, maxRedirects: 0 });
  if (response.status() !== 200) throw new Error(`${url}: ${response.status()}`);
  return await response.json() as Record<string, unknown>;
}

function catalogIdentity(value: Record<string, unknown>): unknown {
  const items = Array.isArray(value.items) ? value.items : [];
  return items.map((item) => {
    const candidate = item as Record<string, unknown>;
    const market = candidate.market as Record<string, unknown> | undefined;
    return {
      id: candidate.id,
      name: candidate.name,
      publicationId: market?.publicationId,
      revision: market?.revision,
      source: candidate.source,
      status: candidate.status,
    };
  }).sort((left, right) => String(left.id).localeCompare(String(right.id)));
}

async function verifyFrontendNetworkBoundaries(context: BrowserContext): Promise<{
  legacyRoutes: string[];
  newFrontendRequests: string[];
}> {
  const page = await context.newPage();
  // The production build may have a different AGENT_API_ORIGIN baked into rewrites.
  await page.route(`${frontendOrigin}/agent-api/auth/me`, async route => {
    const response = await context.request.get(`${backendOrigin}/auth/me`, { maxRedirects: 0 });
    await route.fulfill({ response });
  });
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));
  await page.goto(`${frontendOrigin}/skills?mode=daily`, { waitUntil: "networkidle" });
  assert.equal(requests.some((url) => url.startsWith(legacyOrigin)), false, "new frontend contacted the legacy frontend");
  assert.equal(requests.some((url) => new URL(url).pathname === "/api/skills"), false, "new frontend contacted legacy /api/skills");
  assert.equal(requests.some((url) => new URL(url).pathname.startsWith("/api/skill-market/")), true, "new frontend did not use its same-origin Skill Market BFF");

  const workRequests: string[] = [];
  page.on("request", (request) => workRequests.push(request.url()));
  await page.goto(`${frontendOrigin}/skills/retired?mode=work`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: /未迁移/ }).waitFor();
  assert.equal(workRequests.some((url) => new URL(url).pathname.startsWith("/api/skill-market/")), false, "work mode sent a Skill Market request");
  const legacyPage = await context.newPage();
  const legacyRoutes = [
    ["/skills", "Skill 广场"],
    ["/skills/mine", "我的 Skill"],
    ["/skills/review", "Skill 审核队列"],
    ["/skills/manage", "发布与安装管理"],
  ] as const;
  for (const [route, heading] of legacyRoutes) {
    const response = await legacyPage.goto(`${legacyOrigin}${route}`, { waitUntil: "domcontentloaded" });
    assert.equal(response?.ok(), true, `legacy route failed: ${route}`);
    await legacyPage.getByRole("heading", { name: heading }).waitFor();
  }
  return {
    legacyRoutes: legacyRoutes.map(([route]) => route),
    newFrontendRequests: requests.filter((url) => new URL(url).pathname.startsWith("/api/skill-market/")),
  };
}

async function requireBuild(target: string, label: string): Promise<void> {
  await access(target).catch(() => { throw new Error(`${label} build is missing: ${target}`); });
}

function requiredPath(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return path.resolve(value);
}

function gitState(root: string): { commit: string; dirty: boolean } {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  const status = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" });
  assert.equal(status.status, 0, status.stderr);
  return { commit: result.stdout.trim(), dirty: status.stdout.trim().length > 0 };
}

async function buildId(target: string): Promise<string> {
  return (await readFile(target, "utf8")).trim();
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
