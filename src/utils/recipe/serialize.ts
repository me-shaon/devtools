/**
 * Recipes as compact JSON strings, and named recipes in localStorage.
 * A saved or copied recipe holds only the steps. It never holds the input,
 * and it never holds secret arguments such as keys. They are blank after a load.
 */
import { defaultArgs, getOperation, type OpArg } from "./ops";
import type { Step } from "./run";

export const SAVED_RECIPES_KEY = "devtools-recipe-saved";

interface StoredStep {
  op: string;
  args?: Record<string, unknown>;
  off?: true;
}

let keyCounter = 0;
export const newStepKey = () => `s${Date.now().toString(36)}${(keyCounter++).toString(36)}`;

export function createStep(opId: string, args?: Record<string, unknown>): Step {
  const operation = getOperation(opId);
  if (!operation) throw new Error(`Unknown operation "${opId}".`);
  return { key: newStepKey(), opId, args: { ...defaultArgs(operation), ...args }, enabled: true };
}

/** A value of the argument's type, or undefined when the value does not fit. */
function coerce(arg: OpArg, value: unknown): unknown {
  switch (arg.type) {
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    case "select":
      return typeof value === "string" && arg.options?.includes(value) ? value : undefined;
    default:
      return typeof value === "string" ? value : undefined;
  }
}

/** The recipe as a compact JSON string. Default and secret arguments are left out. */
export function serializeRecipe(steps: Step[]): string {
  const stored: StoredStep[] = steps.map((step) => {
    const operation = getOperation(step.opId);
    const out: StoredStep = { op: step.opId };
    const args: Record<string, unknown> = {};
    for (const arg of operation?.args ?? []) {
      if (arg.secret) continue;
      const value = step.args[arg.id];
      if (value !== undefined && value !== arg.default) args[arg.id] = value;
    }
    if (Object.keys(args).length) out.args = args;
    if (!step.enabled) out.off = true;
    return out;
  });
  return JSON.stringify(stored);
}

/**
 * Reads a recipe string. Unknown arguments are dropped. Secret arguments are blank.
 * @throws Error for text that is not a recipe, or for an unknown operation
 */
export function parseRecipe(textValue: string): Step[] {
  let data: unknown;
  try {
    data = JSON.parse(textValue.trim());
  } catch {
    throw new Error("This is not a recipe. Copy a recipe with Copy recipe and paste it again.");
  }
  if (!Array.isArray(data)) throw new Error("This is not a recipe. A recipe is a JSON list of steps.");
  return data.map((item, index) => {
    const stored = item as StoredStep;
    if (!stored || typeof stored !== "object" || typeof stored.op !== "string") throw new Error(`Step ${index + 1} has no operation.`);
    const operation = getOperation(stored.op);
    if (!operation) throw new Error(`Step ${index + 1} uses an unknown operation "${stored.op}".`);
    const args = defaultArgs(operation);
    for (const arg of operation.args) {
      if (arg.secret) continue;
      const value = coerce(arg, stored.args?.[arg.id]);
      if (value !== undefined) args[arg.id] = value;
    }
    return { key: newStepKey(), opId: stored.op, args, enabled: stored.off !== true };
  });
}

export interface SavedRecipe {
  name: string;
  recipe: string;
}

export function loadSavedRecipes(storage: Storage = localStorage): SavedRecipe[] {
  try {
    const data = JSON.parse(storage.getItem(SAVED_RECIPES_KEY) ?? "[]");
    if (!Array.isArray(data)) return [];
    return data.filter((r): r is SavedRecipe => r && typeof r.name === "string" && typeof r.recipe === "string");
  } catch {
    return [];
  }
}

function writeSaved(list: SavedRecipe[], storage: Storage) {
  storage.setItem(SAVED_RECIPES_KEY, JSON.stringify(list));
}

/** Saves the steps under a name. A recipe with the same name is replaced. */
export function saveRecipe(name: string, steps: Step[], storage: Storage = localStorage): SavedRecipe[] {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Enter a name.");
  const list = loadSavedRecipes(storage).filter((r) => r.name !== trimmed);
  list.unshift({ name: trimmed, recipe: serializeRecipe(steps) });
  writeSaved(list, storage);
  return list;
}

export function deleteSavedRecipe(name: string, storage: Storage = localStorage): SavedRecipe[] {
  const list = loadSavedRecipes(storage).filter((r) => r.name !== name);
  writeSaved(list, storage);
  return list;
}
