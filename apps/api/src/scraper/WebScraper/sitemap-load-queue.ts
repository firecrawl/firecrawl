const MAX_CONCURRENT_LOADS = 5;
const EXTRA_LOAD_INTERVAL_MS = 250;
const BUSY_TIMER_DELAY_MS = 50;

/**
 * Limits how many sitemap files one map or crawl loads and parses at once.
 * Every load costs main thread time and memory for as long as it is held, so
 * a sitemap index of large files must not load them all together.
 *
 * When no load has started for EXTRA_LOAD_INTERVAL_MS, one more starts over
 * the limit, so files that are only slow to arrive do not hold up the rest.
 * That is skipped while the timer itself runs late, which means the main
 * thread is already busy.
 */
export class SitemapLoadQueue {
  private active = 0;
  private readonly waiting: Array<() => void> = [];
  private timer: NodeJS.Timeout | undefined;

  /** `isDone` reports that further sitemaps cannot add any URL. */
  constructor(private readonly isDone: () => boolean) {}

  /**
   * Waits for a turn and returns the function that ends it, which is safe to
   * call more than once. Returns null when the load is no longer needed.
   */
  async acquire(abort?: AbortSignal): Promise<(() => void) | null> {
    if (this.active < MAX_CONCURRENT_LOADS) {
      this.active++;
    } else {
      await new Promise<void>(resolve => {
        this.waiting.push(resolve);
        if (this.waiting.length === 1) {
          this.scheduleExtraLoad();
        }
      });
    }

    let released = false;
    const release = () => {
      if (released) {
        return;
      }
      released = true;
      this.active--;
      if (this.active < MAX_CONCURRENT_LOADS) {
        this.startNext();
      }
    };

    if (abort?.aborted || this.isDone()) {
      release();
      return null;
    }
    return release;
  }

  private startNext() {
    const start = this.waiting.shift();
    if (start) {
      this.active++;
      start();
    }
    this.scheduleExtraLoad();
  }

  private scheduleExtraLoad() {
    clearTimeout(this.timer);
    if (this.waiting.length === 0) {
      return;
    }
    const due = performance.now() + EXTRA_LOAD_INTERVAL_MS;
    this.timer = setTimeout(() => {
      if (performance.now() - due > BUSY_TIMER_DELAY_MS) {
        this.scheduleExtraLoad();
      } else {
        this.startNext();
      }
    }, EXTRA_LOAD_INTERVAL_MS);
  }
}
