/** Runs the Charset Converter in a Web Worker for input over 1 MB, in the pattern of extract-client.ts. */
import { convertCharset, type ConvertResult, type ConvertSource } from "@/utils/charset";

/** Input above this many bytes or characters is converted in the worker. */
export const WORKER_THRESHOLD = 1024 * 1024;

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 0;
const pending = new Map<number, { resolve: (result: ConvertResult) => void; reject: (e: Error) => void }>();

const getWorker = () => {
  if (workerFailed || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./charset.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ id: number; result?: ConvertResult; error?: string }>) => {
        const task = pending.get(event.data.id);
        if (!task) return;
        pending.delete(event.data.id);
        if (event.data.result) task.resolve(event.data.result);
        else task.reject(new Error(event.data.error ?? "Could not convert the input."));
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

const sourceSize = (source: ConvertSource) => ("text" in source ? source.text.length : source.bytes.length);

/** Converts the source. Input over 1 MB goes to the worker, so the window stays responsive. */
export async function convertAsync(source: ConvertSource, to: string, bom: boolean): Promise<ConvertResult> {
  const active = sourceSize(source) > WORKER_THRESHOLD ? getWorker() : null;
  if (!active) return convertCharset(source, to, { bom });
  const id = ++nextId;
  try {
    return await new Promise<ConvertResult>((resolve, reject) => {
      pending.set(id, { resolve, reject });
      active.postMessage({ id, source, to, bom });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "worker-failed") return convertCharset(source, to, { bom });
    throw error;
  }
}
