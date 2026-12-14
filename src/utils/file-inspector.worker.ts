import { runTask, type InspectorRequest } from "./file-inspector";

interface WorkerScope {
  onmessage: ((event: MessageEvent<InspectorRequest>) => void) | null;
  postMessage(message: unknown): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = async (event: MessageEvent<InspectorRequest>) => {
  const { id } = event.data;
  try {
    scope.postMessage({ id, result: await runTask(event.data) });
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : "Could not read the file." });
  }
};
