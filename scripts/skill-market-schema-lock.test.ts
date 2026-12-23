import { createHash } from "node:crypto";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { verifyPinnedSkillMarketSchema } from "./skill-market-schema-lock";

const schemaPath = path.resolve(
  "src/features/skills/contracts/schema/skill-market.v2.json",
);
const lockPath = path.resolve(
  "src/features/skills/contracts/schema/skill-market.v2.lock.json",
);
const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) =>
    rm(directory, { force: true, recursive: true })
  ));
});

describe("verifyPinnedSkillMarketSchema", () => {
  it("verifies the pinned version, source commit, hash, and Skill Market scope", async () => {
    const verified = await verifyPinnedSkillMarketSchema();
    expect(verified.lock).toMatchObject({
      contractId: "skill-market.v2",
      operationCount: 28,
      schemaVersion: "2.0.0",
      sha256: "7e85e8e701b80f7e3596226ea412154dbf195a2cd317c9a0cee9d20313a7a1b5",
      sourceCommit: "0e3536750f4ab2dbe0293985b3dfe8dcbb81ed4a",
    });
  });

  it("requires a DSI session and signed gateway proof on every operation", async () => {
    const { document } = await verifyPinnedSkillMarketSchema();
    expect(document.components).toMatchObject({
      securitySchemes: {
        DsiSession: { in: "cookie", name: "dsi_app_session" },
        SkillMarketPrincipalSignature: { in: "header", name: "x-skill-principal-signature" },
      },
    });
    const paths = document.paths as Record<string, Record<string, { security: unknown }>>;
    for (const path of Object.values(paths)) {
      for (const operation of Object.values(path)) {
        expect(operation.security).toEqual([{ DsiSession: [], SkillMarketPrincipalSignature: [] }]);
      }
    }
    expect(JSON.stringify(document)).not.toMatch(/x-skill-principal-(id|roles|permissions|managed-scenarios)/);
  });

  it("fails closed when the pinned bytes drift", async () => {
    const fixture = await createFixture();
    await writeFile(fixture.schemaPath, `${await readFile(fixture.schemaPath, "utf8")}\n`);
    await expect(verifyPinnedSkillMarketSchema(fixture)).rejects.toThrow("SHA-256");
  });

  it("fails closed when version metadata drifts", async () => {
    const fixture = await createFixture();
    const lock = JSON.parse(await readFile(fixture.lockPath, "utf8"));
    lock.schemaVersion = "2.0.1";
    await writeFile(fixture.lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    await expect(verifyPinnedSkillMarketSchema(fixture)).rejects.toThrow("version");
  });

  it("rejects unrelated backend paths even with a matching updated hash", async () => {
    const fixture = await createFixture();
    const document = JSON.parse(await readFile(fixture.schemaPath, "utf8"));
    document.paths["/api/other-module"] = { get: { responses: { "200": { description: "no" } } } };
    const schema = `${JSON.stringify(document, null, 2)}\n`;
    await writeFile(fixture.schemaPath, schema);
    const lock = JSON.parse(await readFile(fixture.lockPath, "utf8"));
    lock.sha256 = createHash("sha256").update(schema).digest("hex");
    lock.operationCount += 1;
    await writeFile(fixture.lockPath, `${JSON.stringify(lock, null, 2)}\n`);
    await expect(verifyPinnedSkillMarketSchema(fixture)).rejects.toThrow(
      "outside /api/skill-market",
    );
  });
});

async function createFixture(): Promise<{ lockPath: string; schemaPath: string }> {
  const directory = await mkdtemp(path.join(tmpdir(), "agent-hub-skill-schema-"));
  temporaryDirectories.push(directory);
  const fixture = {
    lockPath: path.join(directory, "skill-market.v2.lock.json"),
    schemaPath: path.join(directory, "skill-market.v2.json"),
  };
  await Promise.all([
    copyFile(lockPath, fixture.lockPath),
    copyFile(schemaPath, fixture.schemaPath),
  ]);
  return fixture;
}
