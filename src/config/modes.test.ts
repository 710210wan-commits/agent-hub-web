import { describe, expect, it } from "vitest";
import { isLegacyWork, legacyDestination, withMode } from "./modes";

describe("native mode links", () => {
  it.each(["work", "2"])("recognizes %s before normalizing", value => {
    expect(isLegacyWork(value)).toBe(true);
    expect(legacyDestination("/settings", new URLSearchParams({mode:value, section:"model"})))
      .toBe("/settings?mode=1&section=model");
  });

  it("keeps native conversation query and hash data", () => {
    expect(withMode("/chat?mode=daily&conversation=abc&panel=open#answer", "daily"))
      .toBe("/chat?mode=1&conversation=abc&panel=open#answer");
  });

  it("does not treat an old unqualified thread as a native resource", () => {
    expect(legacyDestination("/chat", new URLSearchParams("thread_id=old")))
      .toBe("/chat?mode=1&notice=legacy-work");
  });
});
