import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { ClipboardPaste, Download, FileUp, FolderOpen, Save, Trash2, Wand2, X } from "lucide-react";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { toast } from "sonner";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { CopyButton } from "@/components/tools/CopyButton";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { saveFile } from "@/lib/desktop";
import { formatBytes } from "@/utils/hash";
import { hexDump } from "@/utils/hexdump";
import { runMagic, type MagicResult } from "@/utils/recipe/magic";
import { bytes, dataSize, getOperation, readableText, text, type Data } from "@/utils/recipe/ops";
import { runRecipe, RunAborted, type RecipeRun, type Step } from "@/utils/recipe/run";
import { createStep, deleteSavedRecipe, loadSavedRecipes, parseRecipe, saveRecipe, serializeRecipe, type SavedRecipe } from "@/utils/recipe/serialize";
import { OperationList } from "./recipe/OperationList";
import { StepList, type RecipeExample } from "./recipe/StepList";

const CURRENT_KEY = "devtools-recipe-current";
const MAX_FILE_BYTES = 16 * 1024 * 1024;
/** The hex view shows at most this many bytes. Download has all of them. */
const MAX_HEX_BYTES = 256 * 1024;
const RUN_DELAY_MS = 250;

const EXAMPLES: RecipeExample[] = [
  { name: "Unpack gzip JSON", steps: [{ opId: "from-base64" }, { opId: "gunzip" }, { opId: "json-format" }], input: "H4sIAAAAAAAC/6tWKsnPz1GyUipKTc4sSFXSUSouSS0oVrIy1lHKyU9OBEqVFJWm1gIAZuMcySgAAAA=" },
  { name: "Pack text for a URL", steps: [{ opId: "gzip" }, { opId: "to-base64", args: { alphabet: "url" } }], input: '{"name":"DevTools","tools":["recipe"]}' },
  { name: "Find indicators in a report", steps: [{ opId: "refang" }, { opId: "extract" }, { opId: "sort-lines" }], input: "Beacon to hxxps[://]update-check[.]example/a.php from 203.0.113[.]7. Contact soc[@]example[.]org." },
];

const FAQ_ITEMS: ToolFaqItem[] = [
  { q: "How does a recipe work?", a: "Each step takes the output of the step before it. The first step takes the input. The output updates as you type. A step that fails stops the run and shows its error." },
  { q: "How do I change the order of steps?", a: "Drag a step by its handle. Or focus a step and press Alt+Up or Alt+Down. Delete removes the focused step." },
  { q: "What does Magic do?", a: "Magic tries the decoders that match the data, up to three in a row. It scores each result by printable characters, valid JSON or XML, English letter frequencies and entropy, and shows the best chains. It stops after 200 tries or half a second. Click a chain to add it after the steps. When a step fails, Magic reads the data that reaches that step, and the chain goes in before it." },
  { q: "Text or bytes?", a: "Steps pass text or bytes. Text becomes UTF-8 bytes when a step needs bytes, and bytes become text when a step needs text. When the output is not valid UTF-8, the output pane shows it as hex." },
  { q: "Are my keys saved?", a: "No. Save, Copy recipe and the recipe kept for the next visit hold only the steps and their options. Keys are left out, so enter them again after a load. The input is never saved." },
  { q: "Can I see the result of one step?", a: "Yes. Click a step, or focus it and press Enter. The output pane then shows that step's output. Click the step again to see the last output." },
  { q: "Is my data uploaded?", a: "No. Every step runs on this device." },
];

function readCurrent(): Step[] {
  try {
    const saved = localStorage.getItem(CURRENT_KEY);
    return saved ? parseRecipe(saved) : [];
  } catch {
    return [];
  }
}

type PopoverId = "magic" | "save" | "load";

/** A Magic result with the place its chains go: before the step that fails, or null for the end. */
interface MagicFound {
  result: MagicResult;
  insertAt: number | null;
}

/** A small panel under a toolbar button. Escape or a click outside closes it. */
function ToolbarPopover({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!ref.current?.contains(target) && !(target as HTMLElement).closest?.("[data-popover-trigger]")) onClose();
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [onClose]);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input, button:not(:disabled)")?.focus();
  }, []);
  return (
    <div
      ref={ref}
      className="recipe-popover"
      role="dialog"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {children}
    </div>
  );
}

const chainName = (steps: { opId: string }[]) => steps.map((s) => getOperation(s.opId)?.name ?? s.opId).join(" → ");
const preview = (data: Data) => {
  const value = readableText(data) ?? "";
  return value.length > 120 ? `${value.slice(0, 120)}…` : value;
};

export function Recipe() {
  const [steps, setSteps] = useState<Step[]>(readCurrent);
  const [input, setInput] = useState("");
  const [file, setFile] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [run, setRun] = useState<RecipeRun | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [popover, setPopover] = useState<PopoverId | null>(null);
  const [magic, setMagic] = useState<MagicFound | "running" | null>(null);
  const [saved, setSaved] = useState<SavedRecipe[]>(() => loadSavedRecipes());
  const [saveName, setSaveName] = useState("");
  const [hexView, setHexView] = useState<boolean | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const triggers = useRef(new Map<PopoverId, HTMLButtonElement | null>());
  const magicAbort = useRef<AbortController | null>(null);

  const inputData = useMemo<Data>(() => (file ? bytes(file.bytes) : text(input)), [file, input]);
  const pending = useMemo(() => ({ data: inputData, steps }), [inputData, steps]);
  const debounced = useDebouncedValue(pending, RUN_DELAY_MS);

  // Keep the chain for the next visit. Keys are stripped, and the input is never stored.
  useEffect(() => {
    try {
      if (steps.length) localStorage.setItem(CURRENT_KEY, serializeRecipe(steps));
      else localStorage.removeItem(CURRENT_KEY);
    } catch {
      /* The recipe still works for this session. */
    }
  }, [steps]);

  // Run live. A newer input or chain aborts the run before it.
  useEffect(() => {
    const { data, steps: chain } = debounced;
    const controller = new AbortController();
    runRecipe(data, chain, { signal: controller.signal }).then(setRun, (e) => {
      if (!(e instanceof RunAborted)) setRun({ results: [], ms: 0, failedAt: 0 });
    });
    return () => controller.abort();
  }, [debounced]);

  useEffect(() => () => magicAbort.current?.abort(), []);

  const hasInput = file ? true : input.length > 0;
  const sameChain = debounced.steps === steps;
  const stale = !sameChain || debounced.data !== inputData;
  const selectedIndex = steps.findIndex((s) => s.key === selected);
  const shownResult = selectedIndex >= 0 ? run?.results[selectedIndex] : undefined;
  const output = selectedIndex >= 0 ? shownResult?.output : run?.output;
  const failedAt = run?.failedAt;
  const failedStep = failedAt !== undefined ? steps[failedAt] : undefined;
  const error = failedAt !== undefined && failedStep && (selectedIndex < 0 || selectedIndex >= failedAt) ? run?.results[failedAt]?.error : undefined;
  const outputText = useMemo(() => (output ? readableText(output) : null), [output]);
  const showHex = output !== undefined && (outputText === null || (output.kind === "bytes" && hexView === true));
  const shownText = useMemo(() => {
    if (!output) return "";
    if (!showHex) return outputText ?? "";
    const raw = output.kind === "bytes" ? output.bytes : new TextEncoder().encode(outputText ?? "");
    return hexDump(raw.length > MAX_HEX_BYTES ? raw.subarray(0, MAX_HEX_BYTES) : raw, { bytesPerRow: 8 });
  }, [output, outputText, showHex]);

  const updateSteps = (next: Step[]) => {
    setSteps(next);
    if (selected && !next.some((s) => s.key === selected)) setSelected(null);
  };
  const addStep = (opId: string, index = steps.length) => {
    const next = [...steps];
    next.splice(index, 0, createStep(opId));
    updateSteps(next);
  };
  const moveStep = (from: number, to: number) => {
    const next = [...steps];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    updateSteps(next);
  };
  const changeStep = (key: string, change: Partial<Step>) => updateSteps(steps.map((s) => (s.key === key ? { ...s, ...change } : s)));
  const removeStep = (key: string) => updateSteps(steps.filter((s) => s.key !== key));

  const closePopover = useCallback(() => {
    setPopover((current) => {
      if (current) triggers.current.get(current)?.focus();
      return null;
    });
    magicAbort.current?.abort();
  }, []);

  const startMagic = async () => {
    setPopover("magic");
    setMagic("running");
    magicAbort.current?.abort();
    const controller = new AbortController();
    magicAbort.current = controller;
    // Run the steps as they are now. The live run can be behind, or can have a step that fails.
    // Magic starts from the last good output, and its chain goes in at that place.
    let from = inputData;
    let insertAt: number | null = null;
    try {
      const current = await runRecipe(inputData, steps, { signal: controller.signal });
      if (current.failedAt === undefined) {
        from = current.output ?? inputData;
      } else {
        insertAt = current.failedAt;
        from = current.results[current.failedAt - 1]?.output ?? inputData;
      }
    } catch (e) {
      if (e instanceof RunAborted) return;
      insertAt = 0;
    }
    const result = await runMagic(from, { signal: controller.signal });
    if (!controller.signal.aborted) setMagic({ result, insertAt });
  };

  const applyMagic = (chain: { opId: string; args: Record<string, unknown> }[]) => {
    const at = Math.min(typeof magic === "object" && magic?.insertAt != null ? magic.insertAt : steps.length, steps.length);
    updateSteps([...steps.slice(0, at), ...chain.map((s) => createStep(s.opId, s.args)), ...steps.slice(at)]);
    setSelected(null);
    closePopover();
  };

  const loadExample = (example: RecipeExample) => {
    updateSteps(example.steps.map((s) => createStep(s.opId, s.args)));
    if (!hasInput) setInput(example.input);
  };

  const doSave = () => {
    try {
      setSaved(saveRecipe(saveName, steps));
      toast.success(`Saved ${saveName.trim()}.`);
      setSaveName("");
      closePopover();
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const loadRecipe = (recipe: string, name?: string) => {
    try {
      updateSteps(parseRecipe(recipe));
      setSelected(null);
      if (name) closePopover();
      return true;
    } catch (e) {
      toast.error((e as Error).message);
      return false;
    }
  };

  const pasteRecipe = async () => {
    let clip: string;
    try {
      clip = await navigator.clipboard.readText();
    } catch {
      toast.error("Could not read the clipboard.");
      return;
    }
    if (loadRecipe(clip)) toast.success("Recipe pasted.");
  };

  const openFile = async (picked: File | undefined) => {
    if (!picked) return;
    if (picked.size > MAX_FILE_BYTES) {
      toast.error(`The file is larger than ${formatBytes(MAX_FILE_BYTES)}.`);
      return;
    }
    try {
      setFile({ name: picked.name, bytes: new Uint8Array(await picked.arrayBuffer()) });
    } catch {
      toast.error("Could not read the file. Choose it again.");
    }
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    setDragging(true);
  };
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    setDragging(false);
    void openFile(event.dataTransfer.files[0]);
  };

  const download = async () => {
    if (!output) return;
    const blob = output.kind === "bytes" ? new Blob([output.bytes as BlobPart], { type: "application/octet-stream" }) : new Blob([output.text], { type: "text/plain" });
    const name = output.kind === "bytes" && outputText === null ? "output.bin" : "output.txt";
    try {
      if (await saveFile(blob, name)) toast.success(`Saved ${name}.`);
    } catch (e) {
      toast.error((e as Error).message || "Unable to save the file.");
    }
  };

  const popoverButton = (id: PopoverId, icon: ReactNode, label: string, onClick: () => void, disabled = false) => (
    <button
      ref={(el) => void triggers.current.set(id, el)}
      type="button"
      className="toolbar-text-button"
      data-popover-trigger
      aria-expanded={popover === id}
      aria-haspopup="dialog"
      onClick={() => (popover === id ? closePopover() : onClick())}
      disabled={disabled}
    >
      {icon}
      {label}
    </button>
  );

  const magicPanel = () => {
    if (magic === "running" || magic === null) return <p className="recipe-muted" role="status">Trying decoders…</p>;
    const { result, insertAt } = magic;
    if (!result.suggestions.length) {
      return <p className="recipe-muted" role="status">{result.inputScore >= 60 ? "Looks like plain text already." : "No decoder gave readable output."}</p>;
    }
    return (
      <>
        {insertAt !== null && <p className="recipe-muted">{`Step ${insertAt + 1} fails. A chain goes in before it.`}</p>}
        <ul className="recipe-suggestions">
          {result.suggestions.map((s, i) => (
            <li key={i}>
              <button type="button" onClick={() => applyMagic(s.steps)}>
                <strong>{chainName(s.steps)}</strong>
                <span>{preview(s.output)}</span>
              </button>
            </li>
          ))}
        </ul>
        <p className="recipe-muted">{`${result.tries} ${result.tries === 1 ? "try" : "tries"} in ${Math.round(result.ms)} ms`}</p>
      </>
    );
  };

  const status = () => {
    if (!steps.length) return <span>{hasInput ? formatBytes(dataSize(inputData)) : "Ready"}</span>;
    if (failedAt !== undefined && failedStep) return <span className="text-destructive">{`Step ${failedAt + 1} failed`}</span>;
    const active = steps.filter((s) => s.enabled).length;
    return (
      <span>
        {`${active} of ${steps.length} ${steps.length === 1 ? "step" : "steps"}`}
        {run && !stale ? ` · ${run.ms < 1 ? "<1" : Math.round(run.ms)} ms` : ""}
        {run?.output ? ` · ${formatBytes(dataSize(run.output))}` : ""}
      </span>
    );
  };

  const outputBody = () => {
    if (error) {
      return (
        <div className="recipe-output-error" role="alert">
          <strong>{`Step ${(failedAt ?? 0) + 1}, ${getOperation(failedStep?.opId ?? "")?.name ?? ""}`}</strong>
          <span>{error}</span>
        </div>
      );
    }
    if (!hasInput && !steps.length) return <PaneEmpty title="No output yet" hint="Type input and add steps. The output updates as you go." />;
    if (!output) return <PaneEmpty title="Running…" />;
    return <CodeTextarea id="recipe-output" value={shownText} readOnly aria-label="Output" wrap={showHex ? "off" : undefined} />;
  };

  const outputTitle = selectedIndex >= 0 ? `Step ${selectedIndex + 1} output` : "Output";

  return (
    <ToolWorkspace
      id="recipe"
      wrapToolbar
      firstSize={56}
      toolbar={
        <>
          <div className="recipe-toolbar-item">
            {popoverButton("magic", <Wand2 size={14} aria-hidden="true" />, "Magic", () => void startMagic(), !hasInput)}
            {popover === "magic" && (
              <ToolbarPopover label="Magic suggestions" onClose={closePopover}>
                {magicPanel()}
              </ToolbarPopover>
            )}
          </div>
          <div className="recipe-toolbar-item">
            {popoverButton("save", <Save size={14} aria-hidden="true" />, "Save", () => setPopover("save"), !steps.length)}
            {popover === "save" && (
              <ToolbarPopover label="Save recipe" onClose={closePopover}>
                <form
                  className="recipe-save"
                  onSubmit={(e) => {
                    e.preventDefault();
                    doSave();
                  }}
                >
                  <input value={saveName} onChange={(e) => setSaveName(e.target.value)} placeholder="Name" aria-label="Recipe name" maxLength={80} />
                  <button type="submit" className="toolbar-text-button" disabled={!saveName.trim()}>Save</button>
                </form>
                <p className="recipe-muted">Saves the steps on this device. Keys and input are not saved.</p>
              </ToolbarPopover>
            )}
          </div>
          <div className="recipe-toolbar-item">
            {popoverButton("load", <FolderOpen size={14} aria-hidden="true" />, "Load", () => setPopover("load"))}
            {popover === "load" && (
              <ToolbarPopover label="Saved recipes" onClose={closePopover}>
                {saved.length ? (
                  <ul className="recipe-saved">
                    {saved.map((r) => (
                      <li key={r.name}>
                        <button type="button" className="recipe-saved-name" onClick={() => loadRecipe(r.recipe, r.name)}>
                          {r.name}
                        </button>
                        <button type="button" className="icon-button" onClick={() => setSaved(deleteSavedRecipe(r.name))} aria-label={`Delete ${r.name}`} title="Delete">
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="recipe-muted">No saved recipes yet.</p>
                )}
              </ToolbarPopover>
            )}
          </div>
          <CopyButton value={() => serializeRecipe(steps)} label="Copy recipe" disabled={!steps.length} />
          <button type="button" className="toolbar-text-button" onClick={() => void pasteRecipe()}>
            <ClipboardPaste size={14} aria-hidden="true" />
            Paste recipe
          </button>
          <button
            type="button"
            className="toolbar-text-button"
            onClick={() => {
              updateSteps([]);
              setSelected(null);
            }}
            disabled={!steps.length}
            aria-label="Clear steps"
          >
            <X size={14} aria-hidden="true" />
            Clear
          </button>
        </>
      }
      first={
        <div className="recipe-builder">
          <div className="recipe-builder-grid">
            <EditorPane title="Operations" scroll={false}>
              <OperationList onAdd={(id) => addStep(id)} />
            </EditorPane>
            <EditorPane title="Steps">
              <StepList
                steps={steps}
                results={sameChain ? run?.results ?? [] : []}
                failedAt={sameChain ? failedAt : undefined}
                selected={selected}
                onSelect={setSelected}
                onChange={changeStep}
                onMove={moveStep}
                onRemove={removeStep}
                onInsert={addStep}
                examples={EXAMPLES}
                onExample={loadExample}
              />
            </EditorPane>
          </div>
        </div>
      }
      second={
        <PanelGroup direction="vertical" className="recipe-io">
          <Panel minSize={20} defaultSize={45}>
            <EditorPane
              title={file ? "Input file" : "Input"}
              htmlFor={file ? undefined : "recipe-input"}
              scroll={Boolean(file)}
              actions={
                <>
                  <input
                    ref={fileInputRef}
                    type="file"
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden="true"
                    onChange={(e) => {
                      void openFile(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                  <button type="button" className="toolbar-text-button" onClick={() => fileInputRef.current?.click()}>
                    <FileUp size={14} aria-hidden="true" />
                    Open file
                  </button>
                  {hasInput && (
                    <button type="button" className="toolbar-text-button" onClick={() => (file ? setFile(null) : setInput(""))} aria-label={file ? "Close file" : "Clear input"}>
                      Clear
                    </button>
                  )}
                </>
              }
            >
              <div className={`flex h-full min-h-full flex-col ${dragging ? "bg-accent" : ""}`} onDragOver={onDragOver} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
                {file ? (
                  <div className="space-y-3 p-4">
                    <div className="flex items-center gap-2 rounded-md border bg-muted px-3 py-2 text-sm">
                      <span className="truncate">{file.name}</span>
                      <span className="shrink-0 text-muted-foreground">{formatBytes(file.bytes.length)}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">The file is read on this device. It is not uploaded.</p>
                  </div>
                ) : (
                  <CodeTextarea id="recipe-input" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Paste text, or open a file" />
                )}
              </div>
            </EditorPane>
          </Panel>
          <PanelResizeHandle className="editor-resize" aria-label="Resize input and output" />
          <Panel minSize={20} defaultSize={55}>
            <EditorPane
              title={outputTitle}
              scroll={false}
              actions={
                <>
                  {selectedIndex >= 0 && (
                    <button type="button" className="toolbar-text-button" onClick={() => setSelected(null)}>
                      Show last
                    </button>
                  )}
                  {output?.kind === "bytes" && outputText !== null && !error && (
                    <div className="layout-switch" role="group" aria-label="Output view">
                      <button type="button" aria-pressed={!showHex} onClick={() => setHexView(false)}>Text</button>
                      <button type="button" aria-pressed={showHex} onClick={() => setHexView(true)}>Hex</button>
                    </div>
                  )}
                  <CopyButton value={error ? "" : shownText} label="Copy" ariaLabel="Copy output" />
                  <button type="button" className="toolbar-text-button" onClick={download} disabled={!output || Boolean(error)} aria-label="Download output" title="Download">
                    <Download size={14} aria-hidden="true" />
                  </button>
                </>
              }
            >
              {showHex && output && output.kind === "bytes" && output.bytes.length > MAX_HEX_BYTES && !error && (
                <p className="recipe-muted px-4 py-2">{`Shows the first ${formatBytes(MAX_HEX_BYTES)}. Download has all ${formatBytes(output.bytes.length)}.`}</p>
              )}
              {outputBody()}
            </EditorPane>
          </Panel>
        </PanelGroup>
      }
      status={status()}
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
