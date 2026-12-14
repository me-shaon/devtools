import { extract, type ExtractKind, type ExtractOptions } from "./extract";

interface ExtractRequest {
  id: number;
  text: string;
  kinds: ExtractKind[];
  options: ExtractOptions;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<ExtractRequest>) => void) | null;
  postMessage(message: unknown): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event: MessageEvent<ExtractRequest>) => {
  const { id, text, kinds, options } = event.data;
  try {
    scope.postMessage({ id, result: extract(text, kinds, options) });
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : "Could not read the text." });
  }
};
