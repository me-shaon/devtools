import { useDeferredValue, useMemo, useState } from "react";
import { MonitorSmartphone } from "lucide-react";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { parseUserAgentLines, type ParsedUserAgent } from "@/utils/user-agent";
import { CopyButton } from "./CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "./ToolWorkspace";

/** Lines past this count are not parsed. */
const LINE_LIMIT = 200;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Is the text sent anywhere?",
    a: "No. The parser runs on this device with ua-parser-js and a local list of crawlers and HTTP clients.",
  },
  {
    q: "Why does the device show Desktop?",
    a: "Desktop browsers do not name a device type. A browser string without a device type is shown as Desktop.",
  },
  {
    q: "Can I parse a log extract?",
    a: `Yes. Paste one user agent per line. The tool parses the first ${LINE_LIMIT} lines.`,
  },
  {
    q: "Why is the Windows or macOS version wrong?",
    a: "Browsers freeze the OS version in the string. Windows 11 still reports Windows NT 10.0, and macOS reports 10.15.7. Client Hints carry the real version, and this tool does not read them.",
  },
];

const joined = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(" ");
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const recognized = (ua: ParsedUserAgent) => Boolean(ua.bot || ua.browser.name || ua.os.name || ua.engine.name || ua.device.vendor);

const deviceText = (ua: ParsedUserAgent) => {
  const model = joined(ua.device.vendor, ua.device.model);
  if (ua.device.type) return [capitalize(ua.device.type), model].filter(Boolean).join(" · ");
  // A browser without a device type runs on a desktop computer.
  if (ua.browser.name || ua.os.name) return model ? `Desktop · ${model}` : "Desktop";
  return model;
};

function Value({ text }: { text: string }) {
  return text ? <dd className="select-text font-mono">{text}</dd> : <dd className="text-muted-foreground">Unknown</dd>;
}

function ResultCard({ ua, line, showLine }: { ua: ParsedUserAgent; line: number; showLine: boolean }) {
  const rows: [string, string][] = [
    ["Browser", joined(ua.browser.name, ua.browser.version)],
    ["Engine", joined(ua.engine.name, ua.engine.version)],
    ["OS", joined(ua.os.name, ua.os.version)],
    ["Device", deviceText(ua)],
    ["CPU", ua.cpu.architecture ?? ""],
  ];
  // A crawler or HTTP client string often names nothing else, so only its known values show.
  const shown = ua.bot ? [["Bot", ua.bot] as [string, string], ...rows.filter(([, text]) => text)] : rows;
  return (
    <article aria-label={showLine ? `Line ${line}` : "User agent"} className="space-y-2 border-b border-border/50 p-4 last:border-b-0">
      {showLine && (
        <header className="flex min-w-0 items-baseline gap-2 text-xs">
          <span className="shrink-0 font-semibold">Line {line}</span>
          <span className="min-w-0 truncate font-mono text-muted-foreground" title={ua.ua}>
            {ua.ua}
          </span>
        </header>
      )}
      {recognized(ua) ? (
        <dl className="grid grid-cols-[5rem_1fr] gap-x-4 gap-y-1.5 text-xs">
          {shown.map(([label, text]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <Value text={text} />
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">Not recognized</p>
      )}
    </article>
  );
}

export function UserAgentParser() {
  const [input, setInput] = useState("");
  const text = useDeferredValue(input);

  const { items, total } = useMemo(() => parseUserAgentLines(text, LINE_LIMIT), [text]);
  const unknown = items.filter((ua) => !recognized(ua)).length;
  const anyRecognized = unknown < items.length;
  const error = items.length > 0 && !anyRecognized ? "No browser, OS, or client found." : "";
  const json = useMemo(() => {
    if (!anyRecognized) return "";
    return JSON.stringify(items.length === 1 ? items[0] : items, null, 2);
  }, [items, anyRecognized]);

  return (
    <ToolWorkspace
      id="user-agent"
      toolbar={
        <button type="button" className="toolbar-text-button" onClick={() => setInput(navigator.userAgent)}>
          <MonitorSmartphone size={14} aria-hidden="true" />
          Use this app's user agent
        </button>
      }
      notice={
        error && (
          <div className="workspace-notice" data-tone="error" role="alert">
            {error}
          </div>
        )
      }
      first={
        <EditorPane
          title="User-Agent"
          htmlFor="user-agent-input"
          scroll={false}
          actions={
            input ? (
              <button type="button" className="toolbar-text-button" onClick={() => setInput("")}>
                Clear
              </button>
            ) : undefined
          }
        >
          <CodeTextarea
            id="user-agent-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="One user agent per line"
            autoFocus
            // One string wraps so all of it shows. A log keeps one user agent per row.
            wrap={input.includes("\n") ? "off" : "soft"}
          />
        </EditorPane>
      }
      second={
        <EditorPane title="Parsed" actions={json ? <CopyButton value={json} label="Copy JSON" /> : undefined}>
          {items.length === 0 ? (
            <PaneEmpty title="No user agent yet" hint="Paste a log extract to parse many at once." />
          ) : !anyRecognized ? (
            <PaneEmpty title="Check your input" />
          ) : (
            items.map((ua, i) => <ResultCard key={i} ua={ua} line={i + 1} showLine={items.length > 1} />)
          )}
        </EditorPane>
      }
      help={<ToolFaqSection items={FAQ_ITEMS} />}
      status={
        total > 0 ? (
          <span>
            {total > items.length
              ? `First ${items.length} of ${total.toLocaleString()} lines parsed`
              : `${total} ${total === 1 ? "line" : "lines"}`}
            {unknown > 0 && anyRecognized && ` · ${unknown} not recognized`}
          </span>
        ) : undefined
      }
    />
  );
}
