import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { FileUp } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { blobSource } from "@/utils/byte-source";
import {
  commonMimeTypes,
  contentMatchesName,
  lookupByExtension,
  searchMime,
  sniffMagic,
  type MimeEntry,
} from "@/utils/mime-types";
import { CopyButton } from "./CopyButton";
import { EditorPane, PaneEmpty, ToolWorkspace } from "./ToolWorkspace";

/** Rows past this count are not drawn. The search narrows the list. */
const ROW_LIMIT = 200;
/** Magic bytes sit at the start of a file, so only this much is read. */
const SNIFF_BYTES = 8192;

const COMMON = commonMimeTypes();
const COMMON_SET = new Set(COMMON.map((e) => e.type));

const SOURCES: Record<string, string> = {
  iana: "IANA registry",
  apache: "Apache mime.types",
  nginx: "nginx mime.types",
};

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Where does the data come from?",
    a: "The list comes from mime-db. It merges the IANA registry with the Apache and nginx type lists. Types without a source are in common use but not registered.",
  },
  {
    q: "Is my file uploaded?",
    a: "No. The tool reads the first 8 KB of the file on this device. It checks the extension and the first bytes.",
  },
  {
    q: "Which formats can the content check find?",
    a: "PNG, JPEG, GIF, WebP, AVIF, HEIC, PDF, ZIP, gzip, WebAssembly, MP4, QuickTime, and WebM. Other content shows as unknown.",
  },
  {
    q: "Why do some extensions have more than one type?",
    a: "Different sources use different types for the same extension. The IANA type comes first. Use it in a Content-Type header.",
  },
];

const headerLine = (entry: MimeEntry) =>
  `Content-Type: ${entry.type}${entry.charset ? `; charset=${entry.charset.toLowerCase()}` : ""}`;

function Details({ entry }: { entry: MimeEntry }) {
  return (
    <article className="space-y-4 p-4" aria-labelledby="mime-type-title">
      <h2
        id="mime-type-title"
        className="select-text break-all font-mono text-xl font-semibold"
      >
        {entry.type}
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Extensions</dt>
        <dd className="select-text font-mono">
          {entry.extensions.length ? entry.extensions.join(", ") : "None"}
        </dd>
        {entry.charset && (
          <>
            <dt className="text-muted-foreground">Charset</dt>
            <dd className="select-text font-mono">{entry.charset}</dd>
          </>
        )}
        <dt className="text-muted-foreground">Compressible</dt>
        <dd>
          {entry.compressible === undefined
            ? "Unknown"
            : entry.compressible
              ? "Yes"
              : "No"}
        </dd>
        <dt className="text-muted-foreground">Source</dt>
        <dd>
          {entry.source
            ? (SOURCES[entry.source] ?? entry.source)
            : "Common use, not registered"}
        </dd>
      </dl>
      <div className="flex items-center gap-2 rounded-md bg-muted px-3 py-2">
        <code className="min-w-0 flex-1 select-text break-all text-xs">
          {headerLine(entry)}
        </code>
        <CopyButton value={headerLine(entry)} />
      </div>
    </article>
  );
}

interface CheckedFile {
  name: string;
  size: number;
  byExtension: string | null;
  byContent: string | null;
}

function FileFacts({ file }: { file: CheckedFile }) {
  return (
    <section aria-label="File" className="border-b border-border/50 p-4">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Name</dt>
        <dd className="select-text break-all">{file.name}</dd>
        <dt className="text-muted-foreground">Size</dt>
        <dd>{file.size.toLocaleString()} bytes</dd>
        <dt className="text-muted-foreground">By extension</dt>
        <dd className="select-text font-mono">
          {file.byExtension ?? "Unknown"}
        </dd>
        <dt className="text-muted-foreground">By content</dt>
        <dd className="select-text font-mono">{file.byContent ?? "Unknown"}</dd>
      </dl>
    </section>
  );
}

export function MimeTypes() {
  const [query, setQuery] = useState("");
  const [selectedType, setSelectedType] = useState<string | null>(null);
  const [file, setFile] = useState<CheckedFile | null>(null);
  const [fileError, setFileError] = useState("");
  const request = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const matches = useMemo(() => searchMime(query), [query]);
  // An empty search shows the common types first, then the rest under "All types".
  const groups = useMemo(() => {
    if (query.trim())
      return [{ title: "", items: matches.slice(0, ROW_LIMIT) }];
    const rest = matches
      .filter((e) => !COMMON_SET.has(e.type))
      .slice(0, ROW_LIMIT);
    return [
      { title: "Common", items: COMMON },
      { title: "All types", items: rest },
    ];
  }, [query, matches]);
  const shown = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  // Common types also appear in the full list, so count them once.
  const total = query.trim()
    ? matches.length
    : matches.length + COMMON.filter((e) => !matches.includes(e)).length;
  const selected =
    shown.find((e) => e.type === selectedType) ?? shown[0] ?? null;

  const select = (type: string, focus: boolean) => {
    setSelectedType(type);
    if (focus)
      listRef.current
        ?.querySelector<HTMLButtonElement>(`[data-type="${CSS.escape(type)}"]`)
        ?.focus();
  };

  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    if (
      !selected ||
      !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
    )
      return;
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
    select(shown[next].type, true);
  };

  const clearFile = () => {
    request.current++;
    setFile(null);
    setFileError("");
  };

  const checkFile = async (next: File) => {
    const id = ++request.current;
    setFile(null);
    setFileError("");
    setQuery(next.name);
    setSelectedType(null);
    try {
      const head = await blobSource(next).read(0, SNIFF_BYTES);
      if (id !== request.current) return;
      setFile({
        name: next.name,
        size: next.size,
        byExtension: lookupByExtension(next.name)[0]?.type ?? null,
        byContent: sniffMagic(head),
      });
    } catch (e) {
      if (id === request.current) setFileError((e as Error).message);
    }
  };

  const mismatch =
    file && file.byExtension && !contentMatchesName(file.name, file.byContent);

  return (
    <ToolWorkspace
      wrapToolbar
      id="mime-types"
      toolbar={
        <>
          <Input
            type="search"
            aria-label="Search MIME types"
            className="h-8 w-64 text-sm"
            placeholder="Extension, type, or file name"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            // The search is the only text field, so it takes focus when the tool opens.
            autoFocus
          />
          <input
            ref={fileInput}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-label="File to check"
            onChange={(e) => {
              const next = e.target.files?.[0];
              // Clear the input so choosing the same file again fires a change.
              e.target.value = "";
              if (next) void checkFile(next);
            }}
          />
          <button
            type="button"
            className="toolbar-text-button"
            onClick={() => fileInput.current?.click()}
          >
            <FileUp size={14} aria-hidden="true" />
            Open file
          </button>
        </>
      }
      notice={
        fileError ? (
          <div className="workspace-notice" data-tone="error" role="alert">
            {fileError}
          </div>
        ) : mismatch ? (
          <div className="workspace-notice" data-tone="warning" role="alert">
            The extension says {file.byExtension} but the content looks like{" "}
            {file.byContent}.
          </div>
        ) : null
      }
      first={
        <EditorPane title="Matches">
          {shown.length === 0 ? (
            <PaneEmpty
              title="No matching types"
              hint="Type an extension such as png, or a type such as text/html."
            />
          ) : (
            <ul
              ref={listRef}
              aria-label="MIME types"
              className="py-1"
              onKeyDown={onListKeyDown}
            >
              {groups.map((group) => (
                <li key={group.title}>
                  {group.title && (
                    <h3 className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {group.title}
                    </h3>
                  )}
                  <ul>
                    {group.items.map((entry) => {
                      const isSelected = entry.type === selected?.type;
                      return (
                        <li key={entry.type}>
                          <button
                            type="button"
                            data-type={entry.type}
                            aria-current={isSelected ? "true" : undefined}
                            tabIndex={isSelected ? 0 : -1}
                            onClick={() => select(entry.type, false)}
                            className={`flex w-full items-baseline gap-3 px-3 py-1 text-left text-sm outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring ${
                              isSelected
                                ? "bg-accent text-accent-foreground"
                                : "hover:bg-muted/60"
                            }`}
                          >
                            <span className="min-w-0 truncate font-mono">
                              {entry.type}
                            </span>{" "}
                            {entry.extensions.length > 0 && (
                              <span className="ml-auto max-w-[40%] shrink-0 truncate text-xs text-muted-foreground">
                                {entry.extensions
                                  .map((ext) => `.${ext}`)
                                  .join(" ")}
                              </span>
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
          actions={
            file ? (
              <button
                type="button"
                className="toolbar-text-button"
                onClick={clearFile}
              >
                Clear file
              </button>
            ) : undefined
          }
        >
          {file && <FileFacts file={file} />}
          {selected && <Details entry={selected} />}
        </EditorPane>
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
      status={
        <span>
          {total > shown.length
            ? `${shown.length} of ${total.toLocaleString()} types shown`
            : `${total.toLocaleString()} ${total === 1 ? "type" : "types"}`}
        </span>
      }
    />
  );
}
