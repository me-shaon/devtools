import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, ChevronDown, ChevronRight, FileUp, ListFilter } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CopyButton } from "@/components/tools/CopyButton";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { defang, refang } from "@/utils/defang";
import { DEFAULT_KINDS, EXTRACT_KINDS, KIND_LABELS, type ExtractHit, type ExtractKind } from "@/utils/extract";
import { WORKER_THRESHOLD, extractAsync } from "@/utils/extract-client";

type Mode = "extract" | "defang";
type Direction = "defang" | "refang";
type Sort = "order" | "count" | "alpha";

const MAX_FILE_BYTES = 32 * 1024 * 1024;
/** Rows drawn per group. Copy still includes every value. */
const ROW_LIMIT = 500;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "How does it decide what counts as a match?",
    a: "Each kind has a pattern and a check. IPv4 parts must be from 0 to 255. A domain needs a country code or a known generic TLD, so file names such as app.js are skipped. A domain inside a URL or an email is not listed again. Card numbers have 13 to 19 digits, start with 2 to 6 and pass the Luhn check. Phone numbers need a + and a country code, or the 415-555-0132 shape.",
  },
  {
    q: "What do defang and refang do?",
    a: "Defang makes indicators safe to paste in a report or chat, so nobody opens them by accident. http becomes hxxp, :// becomes [://], @ becomes [@], and dots in hosts and IPs become [.]. Refang reverses this and also reads (.), {.}, [dot], [:] and [at].",
  },
  {
    q: "What does Refang first do?",
    a: "It reads defanged text, such as hxxp://bad[.]com, as live indicators before the search. The list shows the live form. A click still selects the original text.",
  },
  {
    q: "Which IPs does Private IPs hide when it is off?",
    a: "Private (RFC 1918), loopback, link-local, CGNAT, documentation, multicast and reserved IPv4 addresses. For IPv6, only global unicast addresses stay in the list.",
  },
  {
    q: "How large can the text be?",
    a: "Files up to 32 MiB. Text over 1 MB is read in a background worker, so the window stays responsive.",
  },
];

const plural = (count: number, one: string, many: string) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

const csvCell = (value: string) => (/[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

function sortHits(hits: ExtractHit[], sort: Sort): ExtractHit[] {
  if (sort === "order") return hits;
  const sorted = [...hits];
  if (sort === "count") sorted.sort((a, b) => b.count - a.count || a.index - b.index);
  else sorted.sort((a, b) => a.value.localeCompare(b.value, undefined, { numeric: true }));
  return sorted;
}

function groupCsv(kind: ExtractKind, hits: ExtractHit[]): string {
  const hashes = kind === "hash";
  const header = hashes ? "value,type,count,line" : "value,count,line";
  return [header, ...hits.map((hit) => [csvCell(hit.value), ...(hashes ? [csvCell(hit.label ?? "")] : []), hit.count, hit.line].join(","))].join("\n");
}

export function TextExtractor() {
  const [mode, setMode] = useState<Mode>("extract");
  const [input, setInput] = useState("");
  const [kinds, setKinds] = useState<ReadonlySet<ExtractKind>>(() => new Set(DEFAULT_KINDS));
  const [unique, setUnique] = useState(true);
  const [refangFirst, setRefangFirst] = useState(false);
  const [privateIps, setPrivateIps] = useState(true);
  const [sort, setSort] = useState<Sort>("order");
  const [direction, setDirection] = useState<Direction>("defang");
  const [collapsed, setCollapsed] = useState<ReadonlySet<ExtractKind>>(() => new Set());
  const [hits, setHits] = useState<ExtractHit[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const text = useDebouncedValue(input, input.length > WORKER_THRESHOLD ? 400 : 150);

  const kindList = useMemo(() => EXTRACT_KINDS.filter((kind) => kinds.has(kind)), [kinds]);

  useEffect(() => {
    if (mode !== "extract") return;
    const id = ++request.current;
    if (!text || kindList.length === 0) {
      setHits([]);
      setBusy(false);
      return;
    }
    setBusy(true);
    extractAsync(text, kindList, { unique, refangFirst, includePrivateIps: privateIps }).then(
      (result) => {
        if (id !== request.current) return;
        setHits(result);
        setBusy(false);
      },
      (e: Error) => {
        if (id !== request.current) return;
        setHits([]);
        setError(e.message);
        setBusy(false);
      },
    );
  }, [mode, text, kindList, unique, refangFirst, privateIps]);

  const groups = useMemo(() => {
    const byKind = new Map<ExtractKind, ExtractHit[]>();
    for (const hit of hits) {
      const list = byKind.get(hit.kind);
      if (list) list.push(hit);
      else byKind.set(hit.kind, [hit]);
    }
    return EXTRACT_KINDS.filter((kind) => byKind.has(kind)).map((kind) => ({ kind, hits: sortHits(byKind.get(kind) ?? [], sort) }));
  }, [hits, sort]);

  const converted = useMemo(() => (mode !== "defang" || !text ? "" : direction === "defang" ? defang(text) : refang(text)), [mode, text, direction]);

  const totalMatches = hits.reduce((sum, hit) => sum + hit.count, 0);

  const toggleKind = (kind: ExtractKind, on: boolean) =>
    setKinds((current) => {
      const next = new Set(current);
      if (on) next.add(kind);
      else next.delete(kind);
      return next;
    });

  const toggleGroup = (kind: ExtractKind) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(kind)) next.add(kind);
      return next;
    });

  // Select the match in the input. Focus first, so the browser scrolls the selection into view.
  const select = (hit: ExtractHit) => {
    const area = textarea.current;
    if (!area) return;
    area.focus();
    area.setSelectionRange(hit.index, hit.index + hit.length);
  };

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    setError("");
    if (file.size > MAX_FILE_BYTES) {
      setError("Files are limited to 32 MiB.");
      return;
    }
    try {
      // A textarea keeps LF only. Match indexes must count the same characters, so drop CR here.
      setInput((await file.text()).replace(/\r\n?/g, "\n"));
    } catch {
      setError("Could not read the file.");
    }
  };

  const json = () =>
    JSON.stringify(
      Object.fromEntries(groups.map(({ kind, hits: list }) => [kind, list.map(({ value, label, count, line }) => (label ? { value, type: label, count, line } : { value, count, line }))])),
      null,
      2,
    );

  const swap = () => {
    setInput(converted);
    setDirection(direction === "defang" ? "refang" : "defang");
  };

  const extracting = mode === "extract";

  const results = !input ? (
    <PaneEmpty icon={<ListFilter size={20} aria-hidden="true" />} title="Paste text or open a file" hint="Logs, emails and threat reports work. Choose the kinds to find above." />
  ) : kindList.length === 0 ? (
    <PaneEmpty title="Choose at least one kind above" />
  ) : groups.length === 0 ? (
    <PaneEmpty title={busy ? "Searching" : "No matches"} hint={busy ? undefined : "Choose more kinds, or turn on Refang first for hxxp and [.] forms."} />
  ) : (
    <div className="extract-groups">
      {groups.map(({ kind, hits: list }) => {
        const open = !collapsed.has(kind);
        const label = KIND_LABELS[kind];
        return (
          <section key={kind} className="extract-group" aria-label={label}>
            <div className="extract-group-header">
              <button type="button" className="extract-group-toggle" aria-expanded={open} onClick={() => toggleGroup(kind)}>
                {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                {label}
                <span className="extract-count">{list.length.toLocaleString()}</span>
              </button>
              <CopyButton value={() => list.map((hit) => hit.value).join("\n")} label="Copy" ariaLabel={`Copy ${label} list`} />
              <CopyButton value={() => groupCsv(kind, list)} label="CSV" ariaLabel={`Copy ${label} as CSV`} />
            </div>
            {open && (
              <ul className="extract-hits">
                {list.slice(0, ROW_LIMIT).map((hit) => (
                  <li key={`${hit.index}-${hit.value}`} data-hit-row>
                    <button type="button" className="extract-hit" onClick={() => select(hit)} title="Select in the input">
                      {hit.value}
                    </button>
                    {hit.label && <span className="extract-meta">{hit.label}</span>}
                    {hit.count > 1 && <span className="extract-meta" aria-label={`${hit.count} times`}>×{hit.count.toLocaleString()}</span>}
                    <span className="extract-meta extract-line">line {hit.line.toLocaleString()}</span>
                  </li>
                ))}
                {list.length > ROW_LIMIT && (
                  <li className="extract-more">
                    Showing {ROW_LIMIT.toLocaleString()} of {list.length.toLocaleString()}. Copy to get all.
                  </li>
                )}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );

  return (
    <ToolWorkspace
      id="text-extractor"
      wrapToolbar
      toolbar={
        <>
          <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
            <TabsList aria-label="Mode">
              <TabsTrigger value="extract">Extract</TabsTrigger>
              <TabsTrigger value="defang">Defang / Refang</TabsTrigger>
            </TabsList>
          </Tabs>
          {extracting ? (
            <>
              <label className="option-switch indent-control" htmlFor="extract-unique">
                Unique
                <Switch id="extract-unique" checked={unique} onCheckedChange={setUnique} />
              </label>
              <label className="option-switch indent-control" htmlFor="extract-refang">
                Refang first
                <Switch id="extract-refang" checked={refangFirst} onCheckedChange={setRefangFirst} />
              </label>
              <label className="option-switch indent-control" htmlFor="extract-private">
                Private IPs
                <Switch id="extract-private" checked={privateIps} onCheckedChange={setPrivateIps} />
              </label>
              <label className="indent-control">
                Sort
                <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                  <option value="order">First seen</option>
                  <option value="count">Most common</option>
                  <option value="alpha">A to Z</option>
                </select>
              </label>
            </>
          ) : (
            <>
              <Tabs value={direction} onValueChange={(v) => setDirection(v as Direction)} className="indent-control">
                <TabsList aria-label="Direction">
                  <TabsTrigger value="defang">Live to safe</TabsTrigger>
                  <TabsTrigger value="refang">Safe to live</TabsTrigger>
                </TabsList>
              </Tabs>
              <button type="button" className="toolbar-text-button" onClick={swap} disabled={!converted}>
                <ArrowLeftRight size={14} aria-hidden="true" />
                Swap
              </button>
            </>
          )}
        </>
      }
      secondaryToolbar={
        extracting ? (
          <div className="extract-kinds" role="group" aria-label="Kinds">
            {EXTRACT_KINDS.map((kind) => (
              <label key={kind}>
                <input type="checkbox" className="h-3.5 w-3.5 accent-primary" checked={kinds.has(kind)} onChange={(e) => toggleKind(kind, e.target.checked)} />
                {KIND_LABELS[kind]}
              </label>
            ))}
          </div>
        ) : undefined
      }
      notice={
        error ? (
          <div className="workspace-notice" data-tone="error" role="alert">
            {error}
          </div>
        ) : null
      }
      first={
        <EditorPane
          title="Text"
          htmlFor="extract-input"
          scroll={false}
          actions={
            <>
              <input
                ref={fileInput}
                type="file"
                className="sr-only"
                tabIndex={-1}
                aria-label="Open a text file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  // Clear the input so choosing the same file again fires a change.
                  e.target.value = "";
                  void openFile(file);
                }}
              />
              <button type="button" className="toolbar-text-button" onClick={() => fileInput.current?.click()}>
                <FileUp size={14} aria-hidden="true" />
                Open file
              </button>
              {input && (
                <button
                  type="button"
                  className="toolbar-text-button"
                  onClick={() => {
                    setInput("");
                    setError("");
                  }}
                >
                  Clear
                </button>
              )}
            </>
          }
        >
          <CodeTextarea
            ref={textarea}
            id="extract-input"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setError("");
            }}
            placeholder={extracting ? "Paste logs, emails or a threat report" : direction === "defang" ? "Paste URLs, emails, domains or IPs" : "Paste text such as hxxps[://]evil[.]com"}
          />
        </EditorPane>
      }
      second={
        extracting ? (
          <EditorPane title="Matches" actions={<CopyButton value={json} label="Copy JSON" disabled={groups.length === 0} />}>
            {results}
          </EditorPane>
        ) : (
          <EditorPane
            title={direction === "defang" ? "Defanged" : "Refanged"}
            htmlFor={converted ? "extract-output" : undefined}
            scroll={false}
            actions={<CopyButton value={converted} ariaLabel={direction === "defang" ? "Copy defanged text" : "Copy refanged text"} />}
          >
            {converted ? (
              <CodeTextarea id="extract-output" value={converted} readOnly />
            ) : (
              <PaneEmpty title={direction === "defang" ? "Safe text appears here" : "Live text appears here"} />
            )}
          </EditorPane>
        )
      }
      status={
        extracting ? (
          <span>
            {busy && text.length > WORKER_THRESHOLD
              ? "Searching"
              : groups.length === 0
                ? "Ready"
                : unique
                  ? `${plural(hits.length, "value", "values")} · ${plural(totalMatches, "match", "matches")}`
                  : plural(totalMatches, "match", "matches")}
          </span>
        ) : (
          <span>{converted ? `${text.length.toLocaleString()} → ${converted.length.toLocaleString()} characters` : "Ready"}</span>
        )
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
    />
  );
}
