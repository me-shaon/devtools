import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, GripVertical, X } from "lucide-react";
import { getOperation, type OpArg } from "@/utils/recipe/ops";
import type { Step, StepResult } from "@/utils/recipe/run";
import { DRAG_OPERATION } from "./OperationList";

const DRAG_STEP = "application/x-devtools-recipe-step";

export interface RecipeExample {
  name: string;
  steps: { opId: string; args?: Record<string, unknown> }[];
  input: string;
}

interface StepListProps {
  steps: Step[];
  results: StepResult[];
  failedAt?: number;
  selected: string | null;
  onSelect: (key: string | null) => void;
  onChange: (key: string, change: Partial<Step>) => void;
  onMove: (from: number, to: number) => void;
  onRemove: (key: string) => void;
  onInsert: (opId: string, index: number) => void;
  examples: RecipeExample[];
  onExample: (example: RecipeExample) => void;
}

function ArgControl({ arg, value, stepLabel, onChange }: { arg: OpArg; value: unknown; stepLabel: string; onChange: (value: unknown) => void }) {
  const name = `${arg.label}, ${stepLabel}`;
  if (arg.type === "boolean") {
    return (
      <label className="recipe-arg recipe-arg-check">
        <input type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} aria-label={name} />
        {arg.label}
      </label>
    );
  }
  if (arg.type === "select") {
    return (
      <label className="recipe-arg">
        {arg.label}
        <select className="format-select" value={String(value)} onChange={(e) => onChange(e.target.value)} aria-label={name}>
          {arg.options?.map((o) => (
            <option key={o} value={o}>{arg.optionLabels?.[o] ?? o}</option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <label className={`recipe-arg ${arg.type === "text" ? "recipe-arg-wide" : ""}`}>
      {arg.label}
      <input
        type={arg.type === "number" ? "number" : "text"}
        value={String(value ?? "")}
        onChange={(e) => onChange(arg.type === "number" ? Number(e.target.value) : e.target.value)}
        placeholder={arg.placeholder}
        aria-label={name}
        spellCheck={false}
        autoComplete="off"
        className={arg.secret ? "font-mono" : undefined}
      />
    </label>
  );
}

export function StepList({ steps, results, failedAt, selected, onSelect, onChange, onMove, onRemove, onInsert, examples, onExample }: StepListProps) {
  const [dropAt, setDropAt] = useState<number | null>(null);
  const itemRefs = useRef(new Map<string, HTMLLIElement>());
  const focusKey = useRef<string | null>(null);

  // After a keyboard move, keep focus on the moved step.
  useEffect(() => {
    if (!focusKey.current) return;
    itemRefs.current.get(focusKey.current)?.focus();
    focusKey.current = null;
  }, [steps]);

  const move = (index: number, to: number) => {
    if (to < 0 || to >= steps.length) return;
    focusKey.current = steps[index].key;
    onMove(index, to);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLLIElement>, index: number) => {
    if (event.target !== event.currentTarget) return;
    if (event.altKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
      event.preventDefault();
      move(index, index + (event.key === "ArrowUp" ? -1 : 1));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(selected === steps[index].key ? null : steps[index].key);
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      const next = steps[index + 1] ?? steps[index - 1];
      if (next) focusKey.current = next.key;
      onRemove(steps[index].key);
    }
  };

  const dropIndex = (event: DragEvent<HTMLElement>, index: number) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return event.clientY > rect.top + rect.height / 2 ? index + 1 : index;
  };

  const onDragOver = (event: DragEvent<HTMLElement>, index: number) => {
    const types = Array.from(event.dataTransfer.types);
    if (!types.includes(DRAG_OPERATION) && !types.includes(DRAG_STEP)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = types.includes(DRAG_STEP) ? "move" : "copy";
    setDropAt(dropIndex(event, index));
  };

  const onDrop = (event: DragEvent<HTMLElement>, index: number) => {
    event.preventDefault();
    const at = index < 0 ? steps.length : dropIndex(event, index);
    setDropAt(null);
    const opId = event.dataTransfer.getData(DRAG_OPERATION);
    if (opId) return onInsert(opId, at);
    const from = steps.findIndex((s) => s.key === event.dataTransfer.getData(DRAG_STEP));
    if (from >= 0) onMove(from, at > from ? at - 1 : at);
  };

  if (!steps.length) {
    return (
      <div className="recipe-empty" onDragOver={(e) => onDragOver(e, -1)} onDrop={(e) => onDrop(e, -1)}>
        <p>No steps yet</p>
        <span>Click an operation to add it, or drag it here. Each step works on the output of the step before it.</span>
        <div className="recipe-examples" role="group" aria-label="Examples">
          {examples.map((example) => (
            <button key={example.name} type="button" onClick={() => onExample(example)}>
              <strong>{example.name}</strong>
              <span>{example.steps.map((s) => getOperation(s.opId)?.name).join(" → ")}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <ol className="recipe-steps" aria-label="Steps" onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropAt(null)}>
      {steps.map((step, index) => {
        const operation = getOperation(step.opId);
        const result = results[index];
        const label = `step ${index + 1}`;
        const name = operation?.name ?? step.opId;
        const failed = failedAt === index;
        const notRun = failedAt !== undefined && index > failedAt;
        const secret = operation?.args.some((a) => a.secret);
        return (
          <li
            key={step.key}
            ref={(el) => {
              if (el) itemRefs.current.set(step.key, el);
              else itemRefs.current.delete(step.key);
            }}
            className="recipe-step"
            tabIndex={0}
            aria-label={`Step ${index + 1}: ${name}${step.enabled ? "" : ", off"}${failed ? ", failed" : ""}`}
            aria-current={selected === step.key ? "true" : undefined}
            aria-describedby={failed ? `recipe-error-${step.key}` : undefined}
            data-failed={failed || undefined}
            data-off={!step.enabled || undefined}
            data-dim={notRun || undefined}
            data-drop={dropAt === index ? "before" : dropAt === index + 1 && index === steps.length - 1 ? "after" : undefined}
            onKeyDown={(e) => onKeyDown(e, index)}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("button, input, select, label")) return;
              onSelect(selected === step.key ? null : step.key);
            }}
            onDragOver={(e) => onDragOver(e, index)}
            onDrop={(e) => onDrop(e, index)}
          >
            <div className="recipe-step-head">
              <span
                className="recipe-grip"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG_STEP, step.key);
                  e.dataTransfer.effectAllowed = "move";
                }}
                title="Drag to move. Or focus the step and press Alt+Up or Alt+Down."
                aria-hidden="true"
              >
                <GripVertical size={14} />
              </span>
              <span className="recipe-step-index" aria-hidden="true">{index + 1}</span>
              <span className="recipe-step-name">{name}</span>
              {result && !result.error && !result.skipped && <span className="recipe-step-ms" aria-hidden="true">{result.ms < 1 ? "<1 ms" : `${Math.round(result.ms)} ms`}</span>}
              <button
                type="button"
                role="switch"
                aria-checked={step.enabled}
                aria-label={`Run ${label}`}
                className="recipe-switch"
                onClick={() => onChange(step.key, { enabled: !step.enabled })}
                title={step.enabled ? "Turn off" : "Turn on"}
              />
              <button type="button" className="icon-button" onClick={() => move(index, index - 1)} disabled={index === 0} aria-label={`Move ${label} up`} title="Move up (Alt+Up)">
                <ArrowUp size={13} aria-hidden="true" />
              </button>
              <button type="button" className="icon-button" onClick={() => move(index, index + 1)} disabled={index === steps.length - 1} aria-label={`Move ${label} down`} title="Move down (Alt+Down)">
                <ArrowDown size={13} aria-hidden="true" />
              </button>
              <button type="button" className="icon-button" onClick={() => onRemove(step.key)} aria-label={`Remove ${label}`} title="Remove">
                <X size={13} aria-hidden="true" />
              </button>
            </div>
            {operation && operation.args.length > 0 && (
              <div className="recipe-step-args">
                {operation.args.map((arg) => (
                  <ArgControl key={arg.id} arg={arg} value={step.args[arg.id]} stepLabel={label} onChange={(value) => onChange(step.key, { args: { ...step.args, [arg.id]: value } })} />
                ))}
                {secret && <span className="recipe-muted">Keys are not saved or copied.</span>}
              </div>
            )}
            {failed && result?.error && (
              <p className="recipe-step-error" id={`recipe-error-${step.key}`}>{result.error}</p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
