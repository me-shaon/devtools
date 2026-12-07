import { useMemo, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/components/tools/CopyButton";
import { EditorPane, PaneEmpty, ToolWorkspace } from "@/components/tools/ToolWorkspace";
import { saveFile } from "@/lib/desktop";
import { parseColor } from "@/utils/color";
import { PLACEHOLDER_MAX_SIZE, placeholderFontSize, placeholderLabel, placeholderSvg, svgDataUri } from "@/utils/lorem";
import { svgToPng } from "@/utils/mermaid-render";

export interface PlaceholderForm {
  width: string;
  height: string;
  background: string;
  foreground: string;
  text: string;
  fontSize: string;
}

const DEFAULT_PLACEHOLDER: PlaceholderForm = {
  width: "1200",
  height: "630",
  background: "#e2e8f0",
  foreground: "#475569",
  text: "",
  fontSize: "",
};

const PRESETS = [
  { width: 1200, height: 630, purpose: "Open Graph" },
  { width: 1920, height: 1080, purpose: "Full HD" },
  { width: 800, height: 600, purpose: "Blog" },
  { width: 150, height: 150, purpose: "Avatar" },
];

const clampSize = (text: string, fallback: string) => {
  const value = Number.parseInt(text, 10);
  return Number.isNaN(value) ? fallback : String(Math.min(Math.max(value, 1), PLACEHOLDER_MAX_SIZE));
};

interface PlaceholderImageProps {
  /** The form to restore after a switch to Text and back. Undefined shows the defaults. */
  form?: PlaceholderForm;
  onChange: (form: PlaceholderForm) => void;
  /** The Text and Image switch, shown first in the toolbar. */
  modeSwitch: ReactNode;
  help: ReactNode;
}

/** The Image mode of Lorem Ipsum: a placeholder image as SVG, data URI, or PNG. */
export function PlaceholderImage({ form = DEFAULT_PLACEHOLDER, onChange, modeSwitch, help }: PlaceholderImageProps) {
  const [saveError, setSaveError] = useState("");
  const set = (patch: Partial<PlaceholderForm>) => {
    setSaveError("");
    onChange({ ...form, ...patch });
  };

  const width = Number(form.width);
  const height = Number(form.height);
  const fontSize = Number.parseInt(form.fontSize, 10);

  const result = useMemo(() => {
    try {
      const svg = placeholderSvg({
        width,
        height,
        background: form.background,
        foreground: form.foreground,
        text: form.text,
        fontSize: fontSize > 0 ? fontSize : undefined,
      });
      return { svg, uri: svgDataUri(svg) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }, [width, height, form.background, form.foreground, form.text, fontSize]);

  const save = async (kind: "svg" | "png") => {
    if (!("svg" in result) || !result.svg) return;
    setSaveError("");
    try {
      const blob =
        kind === "svg"
          ? new Blob([result.svg], { type: "image/svg+xml" })
          : await svgToPng({ svg: result.svg, width, height }, 1, parseColor(form.background)?.hex ?? "#ffffff");
      await saveFile(blob, `placeholder-${width}x${height}.${kind}`);
    } catch {
      setSaveError(`Could not make the ${kind.toUpperCase()} file. Copy the SVG instead.`);
    }
  };

  const message = "error" in result ? result.error : saveError;
  const ready = "svg" in result;
  const autoSize = Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0;

  const colorRow = (id: string, label: string, key: "background" | "foreground") => (
    <div className="pane-options">
      <label htmlFor={id} className="w-20 font-medium">{label}</label>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <input
          type="color"
          aria-label={`Pick ${label.toLowerCase()}`}
          className="h-7 w-9 shrink-0 cursor-pointer rounded border bg-transparent p-0.5"
          value={parseColor(form[key])?.hex ?? "#000000"}
          onChange={(e) => set({ [key]: e.target.value })}
        />
        <Input
          id={id}
          className="h-7 min-w-0 max-w-40 flex-1 font-mono text-xs"
          spellCheck={false}
          value={form[key]}
          onChange={(e) => set({ [key]: e.target.value })}
        />
      </div>
    </div>
  );

  const sizeInput = (label: string, key: "width" | "height") => (
    <Input
      aria-label={label}
      type="number"
      min={1}
      max={PLACEHOLDER_MAX_SIZE}
      className="h-7 w-20 text-xs"
      value={form[key]}
      onChange={(e) => set({ [key]: e.target.value })}
      onBlur={() => set({ [key]: clampSize(form[key], DEFAULT_PLACEHOLDER[key]) })}
    />
  );

  return (
    <ToolWorkspace
      id="lorem-generator"
      toolbar={modeSwitch}
      notice={
        message ? (
          <div className="workspace-notice" data-tone="error" role="alert">
            {message}
          </div>
        ) : undefined
      }
      first={
        <EditorPane title="Options">
          <div className="pane-options">
            <span className="w-20 font-medium">Size</span>
            <div className="flex items-center gap-2 whitespace-nowrap">
              {sizeInput("Width", "width")}
              <span aria-hidden="true">×</span>
              {sizeInput("Height", "height")}
              <span className="text-muted-foreground">px</span>
            </div>
          </div>
          <div className="pane-options" role="group" aria-label="Preset sizes">
            <span className="w-20 font-medium" aria-hidden="true">Presets</span>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((preset) => (
                <button
                  key={preset.purpose}
                  type="button"
                  className="placeholder-preset"
                  aria-pressed={width === preset.width && height === preset.height}
                  onClick={() => set({ width: String(preset.width), height: String(preset.height) })}
                >
                  {placeholderLabel(preset.width, preset.height)}
                  <span className="text-muted-foreground"> {preset.purpose}</span>
                </button>
              ))}
            </div>
          </div>
          {colorRow("placeholder-background", "Background", "background")}
          {colorRow("placeholder-foreground", "Text color", "foreground")}
          <div className="pane-options">
            <label htmlFor="placeholder-text" className="w-20 font-medium">Text</label>
            <Input
              id="placeholder-text"
              className="h-7 min-w-0 flex-1 text-xs"
              placeholder={autoSize ? placeholderLabel(width, height) : ""}
              value={form.text}
              onChange={(e) => set({ text: e.target.value })}
            />
          </div>
          <div className="pane-options">
            <label htmlFor="placeholder-font-size" className="w-20 font-medium">Font size</label>
            <Input
              id="placeholder-font-size"
              type="number"
              min={1}
              className="h-7 w-20 text-xs"
              placeholder={autoSize ? String(placeholderFontSize(width, height)) : ""}
              value={form.fontSize}
              onChange={(e) => set({ fontSize: e.target.value })}
            />
            <span className="text-muted-foreground">Empty for auto</span>
          </div>
        </EditorPane>
      }
      second={
        <EditorPane
          title="Output"
          actions={
            <>
              <button type="button" className="toolbar-text-button whitespace-nowrap" disabled={!ready} onClick={() => void save("svg")}>
                <Download size={14} aria-hidden="true" />
                Download SVG
              </button>
              <button type="button" className="toolbar-text-button whitespace-nowrap" disabled={!ready} onClick={() => void save("png")}>
                <Download size={14} aria-hidden="true" />
                Download PNG
              </button>
            </>
          }
        >
          {"svg" in result ? (
            <>
              <div className="placeholder-preview">
                <img src={result.uri} alt={`Placeholder, ${placeholderLabel(width, height)} pixels`} />
              </div>
              <div className="placeholder-code">
                <div className="placeholder-code-header">
                  <label htmlFor="placeholder-svg">SVG</label>
                  <CopyButton value={result.svg} ariaLabel="Copy SVG" />
                </div>
                <textarea id="placeholder-svg" className="placeholder-code-text" rows={4} readOnly spellCheck={false} value={result.svg} />
              </div>
              <div className="placeholder-code">
                <div className="placeholder-code-header">
                  <label htmlFor="placeholder-uri">Data URI</label>
                  <CopyButton value={result.uri} ariaLabel="Copy data URI" />
                </div>
                <textarea id="placeholder-uri" className="placeholder-code-text" rows={4} readOnly spellCheck={false} value={result.uri} />
              </div>
            </>
          ) : (
            <PaneEmpty title="No image" hint="Correct the option in the notice above." />
          )}
        </EditorPane>
      }
      status={
        "svg" in result ? (
          <>
            <span>SVG {result.svg.length.toLocaleString()} characters</span>
            <span>Data URI {result.uri.length.toLocaleString()} characters</span>
          </>
        ) : undefined
      }
      help={help}
    />
  );
}
