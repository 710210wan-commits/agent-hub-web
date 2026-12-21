import { describe, expect, it } from "vitest";

import { ConversationEventPageSchema } from "./daily-session-contract";
import { parseConversationSse } from "./conversation-sse";

const conversationId = "10000000-0000-4000-8000-000000000001";
const createdEvent = {
  eventId: "70000000-0000-4000-8000-000000000007",
  eventSeq: "3",
  conversationId,
  schemaVersion: 1,
  type: "conversation.created",
  occurredAt: "2026-11-09T01:03:04.000Z",
  payload: { version: 1 },
} as const;

function responseFromText(text: string): Response {
  return new Response(text, {
    headers: { "content-type": "text/event-stream" },
  });
}

async function collect(text: string) {
  const events = [];
  for await (const event of parseConversationSse(responseFromText(text), conversationId)) {
    events.push(event);
  }
  return events;
}

function frame(input?: {
  event?: string;
  id?: string;
  data?: unknown;
}): string {
  return (
    `event: ${input?.event ?? createdEvent.type}\n` +
    `id: ${input?.id ?? `${conversationId}:${createdEvent.eventSeq}`}\n` +
    `data: ${JSON.stringify(input?.data ?? createdEvent)}\n\n`
  );
}

describe("parseConversationSse", () => {
  it("ignores comments and validates a canonical named event", async () => {
    await expect(collect(`: heartbeat\n\n${frame()}`)).resolves.toEqual([
      createdEvent,
    ]);
  });

  it("rejects an unnamed event instead of accepting the SSE message default", async () => {
    const text =
      `id: ${conversationId}:3\n` +
      `data: ${JSON.stringify(createdEvent)}\n\n`;

    await expect(collect(text)).rejects.toMatchObject({
      code: "INVALID_STREAM_EVENT",
    });
  });

  it("rejects when the named event differs from payload.type", async () => {
    await expect(
      collect(frame({ event: "turn.started" })),
    ).rejects.toMatchObject({ code: "INVALID_STREAM_EVENT" });
  });

  it("rejects an id not scoped to conversationId and eventSeq", async () => {
    await expect(
      collect(frame({ id: `${conversationId}:999` })),
    ).rejects.toMatchObject({ code: "INVALID_STREAM_EVENT" });
  });

  it("rejects data outside the generated ConversationPublicEvent schema", async () => {
    await expect(
      collect(frame({ data: { ...createdEvent, payload: {} } })),
    ).rejects.toMatchObject({ code: "INVALID_STREAM_EVENT" });
  });
});

describe("canonical progress and retry frames", () => {
  const base = {
    ...createdEvent,
    turnId: "20000000-0000-4000-8000-000000000002",
    taskId: "30000000-0000-4000-8000-000000000003",
  };
  it.each([
    ["output.started", { mode: "replace" }],
    ["agent.progress", { phase: "request_understanding", turn: 1 }],
    ["context.compaction", { watermark: "compact", initialPressureRatio: 0.9, pressureRatio: 0.5, compactedMessageCount: 2, compactedGroupCount: 1 }],
    ["loop.guard", { layer: "L1", reason: "exact_duplicate", action: "skip" }],
    ["task.reflexion", { phase: "retry", attemptIndex: 1, nextAttemptIndex: 2, evaluationStatus: "failure" }],
  ] as const)("validates %s identically in SSE and REST", async (type, payload) => {
    const data = { ...base, type, payload, ...(type === "output.started" ? { messageId: base.eventId } : {}) };
    const page = { events: [data], nextAfterSeq: "3", lastEventSeq: "3", hasMore: false };
    await expect(collect(frame({ event: type, data }))).resolves.toEqual([data]);
    expect(ConversationEventPageSchema.parse(page)).toEqual(page);
    const invalid = { ...data, payload: { ...payload, internalPrompt: "private" } };
    await expect(collect(frame({ event: type, data: invalid }))).rejects.toMatchObject({ code: "INVALID_STREAM_EVENT" });
    expect(ConversationEventPageSchema.safeParse({ ...page, events: [invalid] }).success).toBe(false);
  });
});
