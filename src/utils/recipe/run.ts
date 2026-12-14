/** Runs a recipe one step at a time and keeps the output or error of each step. */
import { getOperation, type Data } from "./ops";

export interface Step {
  /** Identifies the step in the list, so React keys and focus survive a move. */
  key: string;
  opId: string;
  args: Record<string, unknown>;
  enabled: boolean;
}

export interface StepResult {
  output?: Data;
  error?: string;
  /** True for a disabled step. It passes its input through. */
  skipped?: boolean;
  ms: number;
}

export interface RecipeRun {
  results: StepResult[];
  /** The output of the last step that ran, or the input when no step ran. */
  output?: Data;
  /** Index of the step that failed. */
  failedAt?: number;
  ms: number;
}

export class RunAborted extends Error {
  constructor() {
    super("The run was stopped.");
    this.name = "RunAborted";
  }
}

interface RunOptions {
  signal?: AbortSignal;
  now?: () => number;
}

/**
 * Runs the steps in order. It stops at the first error. Steps after it get no result.
 * @throws RunAborted when the signal aborts between steps
 */
export async function runRecipe(input: Data, steps: Step[], { signal, now = () => performance.now() }: RunOptions = {}): Promise<RecipeRun> {
  const start = now();
  const results: StepResult[] = [];
  let current = input;
  for (let i = 0; i < steps.length; i++) {
    if (signal?.aborted) throw new RunAborted();
    const step = steps[i];
    if (!step.enabled) {
      results.push({ output: current, skipped: true, ms: 0 });
      continue;
    }
    const stepStart = now();
    const operation = getOperation(step.opId);
    try {
      if (!operation) throw new Error(`Unknown operation "${step.opId}".`);
      current = await operation.run(current, step.args);
      results.push({ output: current, ms: now() - stepStart });
    } catch (e) {
      if (signal?.aborted) throw new RunAborted();
      results.push({ error: (e as Error).message || "The step failed.", ms: now() - stepStart });
      return { results, failedAt: i, ms: now() - start };
    }
  }
  if (signal?.aborted) throw new RunAborted();
  return { results, output: current, ms: now() - start };
}
