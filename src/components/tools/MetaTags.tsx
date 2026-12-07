import { useDeferredValue, useMemo, useState, type ReactNode } from "react";
import { FileUp, Share2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ToolFaqSection, type ToolFaqItem } from "@/components/tools/ToolFaq";
import { ToolDialog } from "@/components/tools/ToolDialog";
import {
  DESCRIPTION_LIMIT,
  EMPTY_META_FIELDS,
  META_TYPES,
  ROBOTS,
  TITLE_LIMIT,
  TWITTER_CARDS,
  buildMetaTags,
  metaWarnings,
  parseMetaTags,
  type MetaFields,
} from "@/utils/meta-tags";
import { CopyButton } from "./CopyButton";
import { CodeTextarea, EditorPane, PaneEmpty, ToolWorkspace } from "./ToolWorkspace";

const SELECT_CLASS = "h-8 w-full rounded-md border border-input bg-background px-2 pr-7 text-sm text-foreground";
const LEGEND_CLASS = "mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground";

const IMPORT_PLACEHOLDER = `<title>Ship faster</title>
<meta name="description" content="…">
<meta property="og:image" content="https://…">`;

const FAQ_ITEMS: ToolFaqItem[] = [
  {
    q: "Why does the preview not show the image?",
    a: "The tool works offline and never loads remote files. Loading the image would also tell its server that you opened it. The preview shows the image URL in its place.",
  },
  {
    q: "Which image size should I use?",
    a: "Use 1200 x 630 pixels (a 1.91:1 ratio) for large image cards. Facebook, LinkedIn, X, and Slack all crop to about this shape. A summary card shows a small square, so keep the subject in the center.",
  },
  {
    q: "Why must URLs be absolute?",
    a: "Social sites read the tags from their own servers. They cannot resolve a path such as /og.png, so use the full https:// address.",
  },
  {
    q: "What do the robots values mean?",
    a: "index, follow lets search engines list the page and follow its links. noindex keeps the page out of search results. nofollow tells them not to follow the links on the page.",
  },
  {
    q: "What does Import HTML read?",
    a: "Paste a <head> or a full page. The tool reads the title, meta tags, and canonical link. It does not run scripts or load anything from the HTML.",
  },
];

const LABELS: Record<string, string> = {
  website: "Website",
  article: "Article",
  product: "Product",
  profile: "Profile",
  summary: "Summary",
  summary_large_image: "Large image",
};

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

function Field({ id, label, counter, children }: { id: string; label: string; counter?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium">
          {label}
        </label>
        {counter}
      </div>
      {children}
    </div>
  );
}

function Counter({ id, length, limit }: { id: string; length: number; limit: number }) {
  return (
    <span id={id} className={`text-xs tabular-nums ${length > limit ? "text-warning" : "text-muted-foreground"}`}>
      {length} / {limit}
    </span>
  );
}

function ImageBox({ image, large }: { image: string; large: boolean }) {
  // Never an <img> or a CSS url(): the preview must not load the image.
  return (
    <div
      className={`flex shrink-0 items-center justify-center bg-muted p-3 text-center text-xs text-muted-foreground ${
        large ? "aspect-[1.91/1] w-full" : "aspect-square w-28 border-r border-border"
      }`}
    >
      <span className="line-clamp-4 select-text break-all">{image ? `Image: ${image}` : "No image"}</span>
    </div>
  );
}

function CardPreview({ fields }: { fields: MetaFields }) {
  const large = fields.twitterCard === "summary_large_image";
  const host = hostOf(fields.url.trim());
  return (
    <div className={`max-w-md overflow-hidden rounded-lg border border-border bg-card ${large ? "" : "flex"}`}>
      <ImageBox image={fields.image.trim()} large={large} />
      <div className="min-w-0 space-y-1 px-3 py-2.5">
        {host && <p className="truncate text-xs uppercase text-muted-foreground">{host}</p>}
        <p className="line-clamp-2 text-sm font-semibold">{fields.title.trim() || fields.siteName.trim() || "Untitled"}</p>
        {fields.description.trim() && <p className="line-clamp-2 text-xs text-muted-foreground">{fields.description.trim()}</p>}
      </div>
    </div>
  );
}

function ImportDialog({ onImport, onClose }: { onImport: (fields: Partial<MetaFields>) => void; onClose: () => void }) {
  const [html, setHtml] = useState("");
  const [error, setError] = useState("");
  const submit = () => {
    const parsed = parseMetaTags(html);
    if (Object.keys(parsed).every((key) => key === "canonical")) setError("No title or meta tags found.");
    else onImport(parsed);
  };
  return (
    <ToolDialog title="Import HTML" onClose={onClose}>
      <CodeTextarea
        aria-label="HTML"
        className="db-dialog-text"
        wrap="off"
        placeholder={IMPORT_PLACEHOLDER}
        value={html}
        onChange={(event) => {
          setHtml(event.target.value);
          setError("");
        }}
      />
      {error && (
        <div className="workspace-notice" data-tone="error" role="alert">
          {error}
        </div>
      )}
      <div className="db-dialog-actions">
        <p>The import replaces every field.</p>
        <button type="button" className="db-dialog-primary" disabled={!html.trim()} onClick={submit}>
          Import
        </button>
      </div>
    </ToolDialog>
  );
}

export function MetaTags() {
  const [fields, setFields] = useState<MetaFields>(EMPTY_META_FIELDS);
  const [importing, setImporting] = useState(false);
  const deferred = useDeferredValue(fields);

  const set = <K extends keyof MetaFields>(key: K, value: MetaFields[K]) => setFields((current) => ({ ...current, [key]: value }));
  const text = (key: { [K in keyof MetaFields]: MetaFields[K] extends string ? K : never }[keyof MetaFields]) => ({
    id: `meta-${key}`,
    value: fields[key],
    onChange: (event: { target: { value: string } }) => set(key, event.target.value),
    autoComplete: "off",
    spellCheck: false,
  });

  const filled = [deferred.title, deferred.description, deferred.url, deferred.image, deferred.siteName].some((value) => value.trim());
  const tags = useMemo(() => (filled ? buildMetaTags(deferred) : ""), [deferred, filled]);
  const warnings = useMemo(() => (filled ? metaWarnings(deferred) : []), [deferred, filled]);
  const count = tags.split("\n").filter((line) => line.startsWith("<") && !line.startsWith("<!--")).length;
  const titleLength = fields.title.trim().length;
  const descriptionLength = fields.description.trim().length;

  return (
    <>
      <ToolWorkspace
        id="meta-tags"
        notice={
          warnings.length ? (
            <div className="workspace-notice" data-tone="warning">
              <ul aria-label="Warnings" className="list-disc space-y-0.5 pl-4">
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
            </div>
          ) : undefined
        }
        first={
          <EditorPane
            title="Fields"
            actions={
              <>
                <button type="button" className="toolbar-text-button" onClick={() => setImporting(true)}>
                  <FileUp size={14} aria-hidden="true" />
                  Import HTML
                </button>
                {filled && (
                  <button type="button" className="toolbar-text-button" onClick={() => setFields(EMPTY_META_FIELDS)}>
                    Clear
                  </button>
                )}
              </>
            }
          >
            <form className="space-y-5 p-4" onSubmit={(event) => event.preventDefault()}>
              <fieldset className="space-y-3">
                <legend className={LEGEND_CLASS}>Page</legend>
                <Field id="meta-title" label="Title" counter={<Counter id="meta-title-count" length={titleLength} limit={TITLE_LIMIT} />}>
                  <Input {...text("title")} aria-describedby="meta-title-count" placeholder="Ship faster" autoFocus />
                </Field>
                <Field
                  id="meta-description"
                  label="Description"
                  counter={<Counter id="meta-description-count" length={descriptionLength} limit={DESCRIPTION_LIMIT} />}
                >
                  <textarea
                    {...text("description")}
                    aria-describedby="meta-description-count"
                    rows={3}
                    className="desktop-input block w-full resize-y rounded-md border border-input bg-transparent px-3 py-1.5 text-sm placeholder:text-muted-foreground"
                    placeholder="One or two sentences about the page."
                  />
                </Field>
                <Field id="meta-url" label="Page URL">
                  <Input {...text("url")} type="url" placeholder="https://example.com/page" />
                </Field>
                <Field id="meta-siteName" label="Site name">
                  <Input {...text("siteName")} placeholder="Example" />
                </Field>
              </fieldset>

              <fieldset className="space-y-3">
                <legend className={LEGEND_CLASS}>Social card</legend>
                <div className="grid grid-cols-2 gap-3">
                  <Field id="meta-type" label="Type">
                    <select id="meta-type" className={SELECT_CLASS} value={fields.type} onChange={(e) => set("type", e.target.value as MetaFields["type"])}>
                      {META_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {LABELS[type]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field id="meta-twitterCard" label="Card">
                    <select
                      id="meta-twitterCard"
                      className={SELECT_CLASS}
                      value={fields.twitterCard}
                      onChange={(e) => set("twitterCard", e.target.value as MetaFields["twitterCard"])}
                    >
                      {TWITTER_CARDS.map((card) => (
                        <option key={card} value={card}>
                          {LABELS[card]}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
                {fields.type === "article" && (
                  <Field id="meta-publishedTime" label="Published">
                    <Input {...text("publishedTime")} placeholder="2026-12-07T09:00:00Z" />
                  </Field>
                )}
                <Field id="meta-image" label="Image URL">
                  <Input {...text("image")} type="url" placeholder="https://example.com/og.png" />
                </Field>
                <Field id="meta-imageAlt" label="Image alt text">
                  <Input {...text("imageAlt")} placeholder="Describe the image" />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field id="meta-imageWidth" label="Image width">
                    <Input {...text("imageWidth")} inputMode="numeric" placeholder="1200" />
                  </Field>
                  <Field id="meta-imageHeight" label="Image height">
                    <Input {...text("imageHeight")} inputMode="numeric" placeholder="630" />
                  </Field>
                </div>
                <Field id="meta-twitterSite" label="X (Twitter) account">
                  <Input {...text("twitterSite")} placeholder="@example" />
                </Field>
              </fieldset>

              <fieldset className="space-y-3">
                <legend className={LEGEND_CLASS}>Advanced</legend>
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input type="checkbox" checked={fields.canonical} onChange={(e) => set("canonical", e.target.checked)} />
                  Add a canonical link
                </label>
                <Field id="meta-robots" label="Robots">
                  <select id="meta-robots" className={SELECT_CLASS} value={fields.robots} onChange={(e) => set("robots", e.target.value as MetaFields["robots"])}>
                    {ROBOTS.map((robots) => (
                      <option key={robots}>{robots}</option>
                    ))}
                  </select>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field id="meta-locale" label="Locale">
                    <Input {...text("locale")} placeholder="en_US" />
                  </Field>
                  <Field id="meta-themeColor" label="Theme color">
                    <Input {...text("themeColor")} placeholder="#0f172a" />
                  </Field>
                </div>
              </fieldset>
            </form>
          </EditorPane>
        }
        second={
          <EditorPane title="Tags" actions={tags ? <CopyButton value={tags} ariaLabel="Copy tags" /> : undefined}>
            {tags ? (
              <div className="space-y-5 p-4">
                <pre id="meta-tags-output" className="select-text whitespace-pre-wrap font-mono text-xs leading-5 [overflow-wrap:anywhere]">
                  {tags}
                </pre>
                <section aria-labelledby="meta-preview-title" className="space-y-2">
                  <h3 id="meta-preview-title" className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Preview
                  </h3>
                  <CardPreview fields={deferred} />
                </section>
              </div>
            ) : (
              <PaneEmpty icon={<Share2 size={20} aria-hidden="true" />} title="Start with a title" hint="Or choose Import HTML to read an existing head." />
            )}
          </EditorPane>
        }
        status={tags ? <span>{`${count} tags`}</span> : undefined}
        help={<ToolFaqSection items={FAQ_ITEMS} />}
      />
      {importing && (
        <ImportDialog
          onClose={() => setImporting(false)}
          onImport={(parsed) => {
            setFields({ ...EMPTY_META_FIELDS, canonical: false, ...parsed });
            setImporting(false);
          }}
        />
      )}
    </>
  );
}
