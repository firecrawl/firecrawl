/** How long one sync scrape may wait on its store writes, all of them together. */
export const SYNC_SCRAPE_WRITE_WAIT_MS = 2000;

/**
 * Wait time shared by the store writes of one sync scrape. Only time spent
 * waiting on a write is charged, so work between the writes never uses it up.
 */
export class WriteWaitBudget {
  private leftMs: number;

  constructor(totalMs: number = SYNC_SCRAPE_WRITE_WAIT_MS) {
    this.leftMs = totalMs;
  }

  /** Whole milliseconds left to wait, never negative. */
  get remainingMs(): number {
    return Math.max(0, Math.floor(this.leftMs));
  }

  /** Waits for `write` to settle however long it takes, and charges the time. */
  async waitFully<T>(write: Promise<T>): Promise<T> {
    const startedAt = performance.now();
    try {
      return await write;
    } finally {
      this.leftMs -= performance.now() - startedAt;
    }
  }

  /**
   * Waits for `write` until the budget runs out, then resolves to `late` and
   * leaves the write running. The caller handles the write's rejection.
   */
  async waitWithin<T, L>(write: Promise<T>, late: L): Promise<T | L> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await this.waitFully(
        Promise.race([
          write,
          new Promise<L>(resolve => {
            timer = setTimeout(() => resolve(late), this.remainingMs);
          }),
        ]),
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
