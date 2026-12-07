import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/tools/CopyButton";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { comboLabel, isModifierKey, jsCondition, keyInfoFrom, locationName, modifierNames, type KeyInfo } from "@/utils/keycode";

const HISTORY_LIMIT = 10;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Should I use key, code, or keyCode?",
    a: "Use key to read the character or action, such as \"a\" or \"Enter\". It follows the keyboard layout. Use code for the physical key position, such as WASD in a game. keyCode and which are deprecated. Use them only for old browsers.",
  },
  {
    q: "Why do Ctrl and Cmd shortcuts still work here?",
    a: "The capture box does not block a key press that holds Ctrl or Cmd. So app shortcuts such as Cmd+K and Cmd+W still work. The box still shows the key.",
  },
  {
    q: "How do I leave the box with the keyboard?",
    a: "Press Shift+Tab. The box keeps Tab so it can show it, but it lets Shift+Tab move the focus.",
  },
  {
    q: "Why does a key show a different character on my Mac?",
    a: "Option changes the character that a key types. Option+A gives \"å\" in key, but code stays KeyA.",
  },
];

interface HistoryEntry {
  id: number;
  info: KeyInfo;
}

/** Shows a space as a quoted string, so the value is not blank. */
const shownValue = (value: string) => (value.trim() ? value : JSON.stringify(value));

function Field({ label, note, value, shown, copy }: { label: string; note?: string; value: string; shown?: string; copy: string }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 flex-col gap-1 rounded-lg border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="font-mono text-xs text-muted-foreground">
          {label}
          {note && <span className="ml-1.5 font-sans italic">{note}</span>}
        </span>
        <CopyButton value={copy} ariaLabel={`Copy ${label}`} iconOnly className="ml-auto" />
      </div>
      <span className="truncate font-mono text-lg font-medium">{value}</span>
      {shown && <span className="text-xs text-muted-foreground">{shown}</span>}
    </div>
  );
}

export function KeycodeInfo() {
  const boxRef = useRef<HTMLDivElement>(null);
  const nextId = useRef(0);
  const [focused, setFocused] = useState(false);
  const [info, setInfo] = useState<KeyInfo | null>(null);
  const [history, setHistory] = useState<HistoryEntry[]>([]);

  useEffect(() => {
    boxRef.current?.focus();
  }, []);

  const capture = (event: KeyboardEvent<HTMLDivElement>) => {
    // Let Ctrl and Cmd shortcuts reach the app and the system, and let Shift+Tab move the focus out.
    const passThrough = event.ctrlKey || event.metaKey || (event.key === "Tab" && event.shiftKey);
    if (!passThrough) event.preventDefault();
    const next = keyInfoFrom(event.nativeEvent);
    setInfo(next);
    // A modifier shows in the box, but only a full key press goes into the history.
    if (!next.repeat && !isModifierKey(next.key)) setHistory((entries) => [{ id: nextId.current++, info: next }, ...entries].slice(0, HISTORY_LIMIT));
  };

  const hint = focused ? "Press any key" : "Click here, then press a key";
  const modifiers = info ? modifierNames(info) : [];
  const condition = info ? jsCondition(info) : "";

  return (
    <div className="space-y-6">
      <div
        ref={boxRef}
        tabIndex={0}
        role="application"
        aria-label="Key capture area. Press a key."
        onKeyDown={capture}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={() => boxRef.current?.focus()}
        data-focused={focused || undefined}
        className="flex min-h-48 cursor-pointer flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed border-border bg-muted/30 p-6 text-center outline-none transition-colors data-[focused]:border-primary/60 data-[focused]:bg-primary/5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        {info ? (
          <>
            <span className="break-all font-mono text-5xl font-semibold sm:text-6xl" aria-live="polite">
              {comboLabel(info)}
            </span>
            <span className="text-sm text-muted-foreground">{hint}</span>
          </>
        ) : (
          <>
            <span className={focused ? "text-lg font-medium" : "text-lg text-muted-foreground"}>{hint}</span>
            <span className="text-sm text-muted-foreground">You see its key, code, key code, location, and modifiers.</span>
          </>
        )}
      </div>

      {info && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="key" value={shownValue(info.key)} copy={info.key} />
            <Field label="code" value={shownValue(info.code)} copy={info.code} />
            <Field label="keyCode" note="deprecated" value={String(info.keyCode)} copy={String(info.keyCode)} />
            <Field label="which" note="deprecated" value={String(info.which)} copy={String(info.which)} />
            <Field label="location" value={String(info.location)} shown={locationName(info.location)} copy={String(info.location)} />
            <Field label="modifiers" value={modifiers.length ? modifiers.join(" + ") : "None"} copy={modifiers.join("+")} />
          </div>

          <div className="space-y-2">
            <h3 className="text-sm font-medium">JavaScript condition</h3>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-3 py-2 font-mono text-sm">{condition}</code>
              <CopyButton value={condition} ariaLabel="Copy JavaScript condition" iconOnly />
            </div>
          </div>
        </>
      )}

      {history.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-medium">History</h3>
            <Button type="button" variant="ghost" size="sm" className="ml-auto" aria-label="Clear history" onClick={() => setHistory([])}>
              Clear
            </Button>
          </div>
          <ol aria-label="History" className="divide-y rounded-lg border">
            {history.map((entry) => (
              <li key={entry.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-mono font-medium">{comboLabel(entry.info)}</span>
                <span className="font-mono text-xs text-muted-foreground">{entry.info.code}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      <ToolFaqSection items={FAQ_ITEMS} />
    </div>
  );
}
