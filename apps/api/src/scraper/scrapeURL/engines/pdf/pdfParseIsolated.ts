import { Worker } from "node:worker_threads";

const PDF_PARSE_PATH = require.resolve("pdf-parse/lib/pdf-parse.js");

const WORKER_SOURCE = `
const { parentPort, workerData } = require("node:worker_threads");
require(workerData.modulePath)(workerData.bytes, { max: workerData.max }).then(
  r => parentPort.postMessage({ ok: true, text: r.text, numpages: r.numpages }),
  e => parentPort.postMessage({ ok: false, error: String(e && e.message ? e.message : e) }),
);
`;

type WorkerMessage =
  | { ok: true; text: string; numpages: number }
  | { ok: false; error: string };

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_HEAP_MB = 512;

/**
 * pdf.js 1.10 inside pdf-parse can spin synchronously forever on malformed
 * page trees, so it runs in a worker that is killed on timeout.
 */
export function runPdfParseIsolated(
  bytes: Uint8Array,
  options: { max: number },
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<{ text: string; numpages: number }> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { modulePath: PDF_PARSE_PATH, bytes, max: options.max },
      resourceLimits: { maxOldGenerationSizeMb: MAX_HEAP_MB },
    });
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(
      () =>
        finish(() =>
          reject(new Error(`pdf-parse timed out after ${timeoutMs}ms`)),
        ),
      Math.max(1, timeoutMs),
    );
    worker.once("message", (msg: WorkerMessage) =>
      finish(() =>
        msg.ok
          ? resolve({ text: msg.text, numpages: msg.numpages })
          : reject(new Error(msg.error)),
      ),
    );
    worker.once("error", error => finish(() => reject(error)));
    worker.once("exit", code =>
      finish(() => reject(new Error(`pdf-parse worker exited (${code})`))),
    );
  });
}
