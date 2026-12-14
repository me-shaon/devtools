/** Runs the File Inspector's analysis in a Web Worker for files over 1 MB, in the pattern of image-reencode.ts. */
import { runTask, type FileAnalysis, type InspectorTask } from "@/utils/file-inspector";
import type { FoundString } from "@/utils/strings-extract";

/** Files above this size are read in the worker. */
export const WORKER_THRESHOLD = 1024 * 1024;

let worker: Worker | null = null;
let workerFailed = false;
let nextId = 0;
const pending = new Map<number, { resolve: (r: unknown) => void; reject: (e: Error) => void }>();

const getWorker = () => {
  if (workerFailed || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./file-inspector.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
        const task = pending.get(event.data.id);
        if (!task) return;
        pending.delete(event.data.id);
        if (event.data.error === undefined) task.resolve(event.data.result);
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

async function run<T>(request: InspectorTask): Promise<T> {
  const active = request.bytes.length > WORKER_THRESHOLD ? getWorker() : null;
  if (!active) return (await runTask(request)) as T;
  const id = ++nextId;
  try {
    // The bytes are copied, not moved, because the page keeps them for the hex dump and Save.
    return await new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (r: unknown) => void, reject });
      active.postMessage({ ...request, id });
    });
  } catch (error) {
    if (error instanceof Error && error.message === "worker-failed") return (await runTask(request)) as T;
    throw error;
  }
}

/** Analyzes the file. Files over 1 MB go to the worker. */
export const inspectFile = (bytes: Uint8Array) => run<FileAnalysis>({ task: "analyze", bytes });

/** Strings in the file, in both encodings. Files over 1 MB go to the worker. */
export const findStrings = (bytes: Uint8Array, minLength: number) => run<FoundString[]>({ task: "strings", bytes, minLength });
