import { describe, expect, it, vi } from "vitest";

import { reloadUntilTotalIncrease } from "./reload-until-increase";

const noSleep = () => Promise.resolve();

describe("reloadUntilTotalIncrease（上传后等待 xiaozhi 异步登记文档）", () => {
  it("首次刷新即看到新文档：只刷新 1 次", async () => {
    const reload = vi.fn().mockResolvedValue(3);
    const total = await reloadUntilTotalIncrease({
      baseline: 2,
      reload,
      sleep: noSleep,
    });
    expect(total).toBe(3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("第 3 次刷新才看到：共刷新 3 次，等待 2 次", async () => {
    const sleep = vi.fn().mockResolvedValue(undefined);
    const reload = vi
      .fn<() => Promise<number>>()
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(2)
      .mockResolvedValueOnce(3);
    const total = await reloadUntilTotalIncrease({
      baseline: 2,
      reload,
      sleep,
      intervalMs: 2000,
    });
    expect(total).toBe(3);
    expect(reload).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it("始终看不到新文档：重试 maxAttempts 次后放弃，返回最后的总数", async () => {
    const reload = vi.fn().mockResolvedValue(2);
    const total = await reloadUntilTotalIncrease({
      baseline: 2,
      reload,
      maxAttempts: 3,
      sleep: noSleep,
    });
    expect(total).toBe(2);
    // 首次 1 次 + 重试 3 次
    expect(reload).toHaveBeenCalledTimes(4);
  });
});
