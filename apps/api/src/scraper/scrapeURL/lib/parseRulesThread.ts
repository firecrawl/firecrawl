import { extname, join } from "node:path";
import { Worker } from "node:worker_threads";
import { ParseRulesTimeoutError } from "../error";
import type { ParseExecutionResult, ParseRules } from "./parseRules";

const TIMEOUT_MS = 30_000;
const MAX_THREADS = 2;
const MAX_HEAP_MB = 1536;
const IDLE_MS = 30 * 60_000;
// A thread keeps the heap a large page made it grow, so it is not kept.
const MAX_REUSE_HTML_CHARS = 2_000_000;

const MODULE_PATH = join(__dirname, `parseRules${extname(__filename)}`);

const THREAD_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
const { executeParseRules } = require(workerData.modulePath);
parentPort.on("message", ({ html, rules }) => {
  let reply;
  try {
    reply = { ok: true, result: executeParseRules(html, rules) };
  } catch (error) {
    reply = { ok: false, error: String(error && error.message ? error.message : error) };
  }
  parentPort.postMessage(reply);
});
`;

type Reply =
  | { ok: true; result: ParseExecutionResult }
  | { ok: false; error: string };

interface Job {
  html: string;
  rules: ParseRules;
  onReply: (reply: Reply) => void;
  onCrash: (error: Error) => void;
}

interface Thread {
  worker: Worker;
  job?: Job;
  stopping: boolean;
  idleTimer?: NodeJS.Timeout;
}

const threads = new Set<Thread>();
const queue: Array<Job> = [];

function stopThread(thread: Thread): void {
  thread.stopping = true;
  thread.job = undefined;
  clearTimeout(thread.idleTimer);
  void thread.worker.terminate();
}

function startThread(): Thread {
  const worker = new Worker(THREAD_SOURCE, {
    eval: true,
    workerData: { modulePath: MODULE_PATH },
    resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
  });
  const thread: Thread = { worker, stopping: false };
  let crash = new Error("Parse rules thread exited unexpectedly");

  worker.on("message", (reply: Reply) => {
    const job = thread.job;
    if (!job) {
      return;
    }
    if (job.html.length > MAX_REUSE_HTML_CHARS) {
      stopThread(thread);
    } else {
      thread.job = undefined;
      thread.idleTimer = setTimeout(() => stopThread(thread), IDLE_MS).unref();
      worker.unref();
    }
    job.onReply(reply);
    runQueue();
  });
  worker.on("error", error => {
    crash = error;
  });
  // A stopped thread counts towards MAX_THREADS until it has really exited.
  worker.on("exit", () => {
    clearTimeout(thread.idleTimer);
    threads.delete(thread);
    thread.job?.onCrash(crash);
    runQueue();
  });

  threads.add(thread);
  return thread;
}

function runQueue(): void {
  for (let job = queue[0]; job; job = queue[0]) {
    let thread = [...threads].find(t => !t.job && !t.stopping);
    if (!thread) {
      if (threads.size >= MAX_THREADS) {
        return;
      }
      thread = startThread();
    }
    queue.shift();
    thread.job = job;
    clearTimeout(thread.idleTimer);
    thread.worker.ref();
    thread.worker.postMessage({ html: job.html, rules: job.rules });
  }
}

/**
 * Runs parse rules off the main thread, so they can be stopped at a time limit.
 * Waiting for a free thread counts towards that limit.
 */
export function runParseRules(
  html: string,
  rules: ParseRules,
  signal: AbortSignal,
  timeoutMs: number = TIMEOUT_MS,
): Promise<ParseExecutionResult> {
  return new Promise((resolve, reject) => {
    const settle = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    const job: Job = {
      html,
      rules,
      onReply: reply => {
        settle();
        if (reply.ok) {
          resolve(reply.result);
        } else {
          reject(new Error(reply.error));
        }
      },
      onCrash: error => {
        settle();
        reject(
          "code" in error && error.code === "ERR_WORKER_OUT_OF_MEMORY"
            ? new ParseRulesTimeoutError()
            : error,
        );
      },
    };
    const cancel = (reason: unknown) => {
      settle();
      const queued = queue.indexOf(job);
      if (queued !== -1) {
        queue.splice(queued, 1);
      }
      for (const thread of threads) {
        if (thread.job === job) {
          stopThread(thread);
        }
      }
      reject(reason);
    };
    const onAbort = () => cancel(signal.reason);
    const timer = setTimeout(
      () => cancel(new ParseRulesTimeoutError()),
      timeoutMs,
    );

    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
    queue.push(job);
    runQueue();
  });
}
