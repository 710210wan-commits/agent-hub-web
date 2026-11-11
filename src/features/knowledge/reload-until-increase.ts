/**
 * 上传成功后等待列表出现新文档。
 *
 * 背景：DSI 的两步上传在 xiaozhi 侧注册文档是异步任务，上传接口返回成功时
 * 文档记录通常还没建好，立刻刷新列表大概率仍是旧的空列表。
 * 这里先立即刷新一次，看不到增量就按固定间隔重试，直到总数超过基线或重试耗尽。
 */
export interface ReloadUntilIncreaseOptions {
  /** 上传前的文档总数（当前文件夹视角） */
  baseline: number;
  /** 刷新列表并返回最新总数 */
  reload: () => Promise<number>;
  /** 首次刷新后的额外重试次数，默认 7（约 14 秒） */
  maxAttempts?: number;
  /** 重试间隔毫秒，默认 2000 */
  intervalMs?: number;
  /** 可注入的睡眠实现（测试用） */
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function reloadUntilTotalIncrease(
  options: ReloadUntilIncreaseOptions,
): Promise<number> {
  const {
    baseline,
    reload,
    maxAttempts = 7,
    intervalMs = 2000,
    sleep = defaultSleep,
  } = options;

  let total = await reload();
  for (let attempt = 0; attempt < maxAttempts && total <= baseline; attempt += 1) {
    await sleep(intervalMs);
    total = await reload();
  }
  return total;
}
