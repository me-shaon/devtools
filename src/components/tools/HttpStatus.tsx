import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Input } from "@/components/ui/input";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CopyButton } from "./CopyButton";
import { EditorPane, PaneEmpty, ToolWorkspace } from "./ToolWorkspace";
import { HTTP_STATUSES, searchStatuses, statusClass, type HttpStatus as Status } from "@/utils/http-status";

const CLASS_DIGITS = [1, 2, 3, 4, 5] as const;
const OFFICIAL_COUNT = HTTP_STATUSES.filter((s) => !s.unofficial).length;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Where do these codes come from?",
    a: "Official codes come from the IANA registry. Most are defined in RFC 9110. Each entry links its code to the RFC section that defines it.",
  },
  {
    q: "What are unofficial codes?",
    a: "Some servers and services use codes that are not registered, for example nginx and Cloudflare. Clients treat an unknown code like the x00 code of its class.",
  },
  {
    q: "What does \"Cacheable by default\" mean?",
    a: "RFC 9110 §15.1 lets caches store these responses without explicit freshness headers. Cache-Control can still change this.",
  },
  {
    q: "How do I search?",
    a: "Type digits to match a code prefix, for example 40. Type 4xx to show a class. Other text matches names, summaries, and vendors.",
  },
];

const classLabel = (digit: number) => `${digit}xx ${statusClass(digit * 100)}`;

function Details({ status }: { status: Status }) {
  return (
    <article className="space-y-4 p-4" aria-labelledby="http-status-title">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="http-status-title" className="select-text text-xl font-semibold">
          <span className="font-mono">{status.code}</span> {status.name}
        </h2>
        {status.unofficial && (
          <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground">{status.unofficial}</span>
        )}
      </div>
      <p className="select-text text-sm font-medium">{status.summary}</p>
      <p className="select-text text-sm text-muted-foreground">{status.details}</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Spec</dt>
        <dd className={status.unofficial ? "" : "select-text font-mono"}>{status.unofficial ? "Not registered with IANA" : status.spec}</dd>
        {status.formerly && (
          <>
            <dt className="text-muted-foreground">Formerly</dt>
            <dd className="select-text">{status.formerly}</dd>
          </>
        )}
      </dl>
      {(status.retry || status.cacheable) && (
        <ul className="flex flex-wrap gap-2 text-xs" aria-label="Flags">
          {status.retry && <li className="rounded-md bg-muted px-2 py-1">Often temporary: retry idempotent requests</li>}
          {status.cacheable && <li className="rounded-md bg-muted px-2 py-1">Cacheable by default</li>}
        </ul>
      )}
    </article>
  );
}

export function HttpStatus() {
  const [query, setQuery] = useState("");
  const [classes, setClasses] = useState<ReadonlySet<number>>(() => new Set());
  const [showUnofficial, setShowUnofficial] = useState(true);
  const [selectedCode, setSelectedCode] = useState<number | null>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const shown = useMemo(
    () =>
      searchStatuses(query).filter(
        (s) => (showUnofficial || !s.unofficial) && (classes.size === 0 || classes.has(Math.floor(s.code / 100))),
      ),
    [query, classes, showUnofficial],
  );
  // A vendor label in the rows helps only when the shown rows differ in vendor.
  const showVendor = new Set(shown.map((s) => s.unofficial ?? "")).size > 1;
  const selected = shown.find((s) => s.code === selectedCode) ?? shown[0] ?? null;

  const groups = useMemo(
    () =>
      CLASS_DIGITS.map((digit) => ({ digit, items: shown.filter((s) => Math.floor(s.code / 100) === digit) })).filter(
        (group) => group.items.length > 0,
      ),
    [shown],
  );

  const toggleClass = (digit: number) =>
    setClasses((current) => {
      const next = new Set(current);
      if (next.has(digit)) next.delete(digit);
      else next.add(digit);
      return next;
    });

  const select = (code: number, focus: boolean) => {
    setSelectedCode(code);
    if (focus) listRef.current?.querySelector<HTMLButtonElement>(`[data-code="${code}"]`)?.focus();
  };

  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (!selected || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const at = shown.indexOf(selected);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? shown.length - 1
          : event.key === "ArrowDown"
            ? Math.min(shown.length - 1, at + 1)
            : Math.max(0, at - 1);
    select(shown[next].code, true);
  };

  const total = showUnofficial ? HTTP_STATUSES.length : OFFICIAL_COUNT;

  return (
    <ToolWorkspace
      wrapToolbar
      id="http-status"
      toolbar={
        <>
          <Input
            type="search"
            aria-label="Search status codes"
            className="h-8 w-56 text-sm"
            placeholder="404, 5xx, or gateway"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            // The search is the only text field, so it takes focus when the tool opens.
            autoFocus
          />
          <div className="layout-switch" role="group" aria-label="Classes">
            {CLASS_DIGITS.map((digit) => (
              <button
                key={digit}
                type="button"
                aria-pressed={classes.has(digit)}
                title={statusClass(digit * 100)}
                onClick={() => toggleClass(digit)}
              >
                {digit}xx
              </button>
            ))}
          </div>
          <label className="flex items-center gap-1.5 text-xs">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-primary"
              checked={showUnofficial}
              onChange={(e) => setShowUnofficial(e.target.checked)}
            />
            Show unofficial codes
          </label>
        </>
      }
      first={
        <EditorPane title="Codes">
          {shown.length === 0 ? (
            <PaneEmpty title="No matching codes" hint="Change the search or the class filter." />
          ) : (
            <ul ref={listRef} aria-label="Status codes" className="py-1" onKeyDown={onListKeyDown}>
              {groups.map((group) => (
                <li key={group.digit}>
                  <h3 className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {classLabel(group.digit)}
                  </h3>
                  <ul>
                    {group.items.map((status) => {
                      const isSelected = status.code === selected?.code;
                      return (
                        <li key={status.code}>
                          <button
                            type="button"
                            data-code={status.code}
                            aria-current={isSelected ? "true" : undefined}
                            tabIndex={isSelected ? 0 : -1}
                            onClick={() => select(status.code, false)}
                            className={`flex w-full items-baseline gap-3 px-3 py-1 text-left text-sm outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring ${
                              isSelected ? "bg-accent text-accent-foreground" : "hover:bg-muted/60"
                            }`}
                          >
                            <span className="font-mono tabular-nums">{status.code}</span>{" "}
                            <span className="min-w-0 truncate">{status.name}</span>
                            {showVendor && status.unofficial && (
                              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{status.unofficial}</span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </li>
              ))}
            </ul>
          )}
        </EditorPane>
      }
      second={
        <EditorPane
          title="Details"
          actions={selected ? <CopyButton value={`${selected.code} ${selected.name}`} /> : undefined}
        >
          {selected && <Details status={selected} />}
        </EditorPane>
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
      status={<span>{shown.length === total ? `${total} codes` : `${shown.length} of ${total} codes`}</span>}
    />
  );
}
