/** Runs the Extractor in a Web Worker for text over 1 MB, in the pattern of file-inspector-client.ts. */
import { extract, type ExtractHit, type ExtractKind, type ExtractOptions } from "@/utils/extract";

/** Text above this many characters is read in the worker. */
export const WORKER_THRESHOLD = 1024 * 1024;

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 0;
const pending = new Map<number, { resolve: (hits: ExtractHit[]) => void; reject: (e: Error) => void }>();

const getWorker = () => {
  if (workerFailed || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./extract.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ id: number; result?: ExtractHit[]; error?: string }>) => {
        const task = pending.get(event.data.id);
        if (!task) return;
        pending.delete(event.data.id);
        if (event.data.error === undefined) task.resolve(event.data.result ?? []);
        else task.reject(new Error(event.data.error));
      };
      worker.onerror = () => {
        workerFailed = true;
        worker?.terminate();
        worker = null;
        for (const task of pending.values()) task.reject(new Error("worker-failed"));
        pending.clear();
      };
    } catch {
      workerFailed = true;
      return null;
    }
  }
  return worker;
};

/** Finds the matches. Text over 1 MB goes to the worker, so typing stays smooth. */
export async function extractAsync(text: string, kinds: ExtractKind[], options: ExtractOptions): Promise<ExtractHit[]> {
  const active = text.length > WORKER_THRESHOLD ? getWorker() : null;
  if (!active) return extract(text, kinds, options);
  const id = ++nextId;
  try {
    return await new Promise<ExtractHit[]>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      active.postMessage({ id, text, kinds, options });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "worker-failed") return extract(text, kinds, options);
    throw error;
  }
}
