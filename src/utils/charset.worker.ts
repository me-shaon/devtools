import { convertCharset, type ConvertSource } from "./charset";

interface ConvertRequest {
  id: number;
  source: ConvertSource;
  to: string;
  bom: boolean;
}

interface WorkerScope {
  onmessage: ((event: MessageEvent<ConvertRequest>) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event: MessageEvent<ConvertRequest>) => {
  const { id, source, to, bom } = event.data;
  try {
    const result = convertCharset(source, to, { bom });
    scope.postMessage({ id, result }, [result.bytes.buffer]);
  } catch (error) {
    scope.postMessage({ id, error: error instanceof Error ? error.message : "Could not convert the input." });
  }
};
