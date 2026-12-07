import { ConversionError, errorAt, setOwn } from "./conversion-error";
import { parseXml } from "./xml-inspector";

/**
 * XML mapping for the Config Converter:
 * - Attributes become keys with an "@" prefix.
 * - Text in an element that has attributes or child elements becomes "#text".
 * - An element with only text becomes a string. Numbers and booleans stay strings unless detectTypes is on.
 * - Repeated sibling elements become an array.
 * - The root element name becomes the single top-level key.
 * - Comments and processing instructions are dropped.
 */

export const XML_COMMENTS_NOTE = "Comments and processing instructions are not kept.";
export const XML_ROOT_NOTE = "XML needs one root element, so the output wraps the data in <root>.";

export interface XmlResult<T> {
  value: T;
  notes: string[];
}

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

const typed = (text: string, detectTypes: boolean): unknown => {
  if (!detectTypes) return text;
  if (text === "true") return true;
  if (text === "false") return false;
  // Only numbers that read back the same, so 1.50 and 9007199254740993 stay text.
  if (NUMBER.test(text) && String(Number(text)) === text) return Number(text);
  return text;
};

/** Rewrites "error on line 1 at column 28: ..." (WebKit, Chromium) and "1:27: ..." (jsdom) as "Line 1, column 28: ...". */
const parserError = (raw: string) => {
  // parseXml words its DTD error for the XML Inspector.
  const first = raw.split("\n")[0].trim().replace("before inspecting XML", "before you convert");
  const match = /^error on line (\d+) at column (\d+):\s*(.*)$/i.exec(first) ?? /^(\d+):(\d+):\s*(.*)$/.exec(first);
  if (!match) return new ConversionError(first);
  const text = match[3].charAt(0).toUpperCase() + match[3].slice(1);
  return errorAt(text, Number(match[1]), Number(match[2]));
};

/** Reads XML into plain data with the mapping above. */
export function xmlToValue(input: string, detectTypes = false): XmlResult<Record<string, unknown>> {
  let document: XMLDocument;
  try {
    document = parseXml(input);
  } catch (error) {
    throw parserError(error instanceof Error ? error.message : "Invalid XML.");
  }
  let dropped = false;

  const readElement = (element: Element): unknown => {
    const out: Record<string, unknown> = {};
    for (const attribute of Array.from(element.attributes)) setOwn(out, `@${attribute.name}`, typed(attribute.value, detectTypes));
    const texts: string[] = [];
    let hasChildren = false;
    for (const node of Array.from(element.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        hasChildren = true;
        const child = node as Element;
        const value = readElement(child);
        // readElement never returns an array, so an array here is a list of repeated siblings.
        const earlier = Object.prototype.hasOwnProperty.call(out, child.nodeName) ? out[child.nodeName] : undefined;
        if (earlier === undefined) setOwn(out, child.nodeName, value);
        else if (Array.isArray(earlier)) earlier.push(value);
        else setOwn(out, child.nodeName, [earlier, value]);
      } else if (node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE) {
        texts.push(node.nodeValue ?? "");
      } else if (node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) {
        dropped = true;
      }
    }
    const text = texts.join("");
    if (!hasChildren && element.attributes.length === 0) return typed(text, detectTypes);
    if (text.trim()) out["#text"] = typed(text.trim(), detectTypes);
    return out;
  };

  for (const node of Array.from(document.childNodes)) {
    if (node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) dropped = true;
  }
  const root = document.documentElement;
  const value: Record<string, unknown> = {};
  setOwn(value, root.nodeName, readElement(root));
  return { value, notes: dropped ? [XML_COMMENTS_NOTE] : [] };
}

// XML 1.0 names, with one optional namespace prefix. Letters include all Unicode letters.
const NAME = /^[\p{L}_][\p{L}\p{N}\p{M}_.-]*(:[\p{L}_][\p{L}\p{N}\p{M}_.-]*)?$/u;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/;

const checkName = (name: string) => {
  if (!NAME.test(name))
    throw new ConversionError(`"${name}" is not a valid XML name. Start with a letter or _, and use only letters, digits, _, -, and dots.`);
  return name;
};

const escapeText = (text: string, path: string) => {
  const control = CONTROL.exec(text);
  if (control) {
    const code = control[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, "0");
    throw new ConversionError(`XML cannot hold the control character U+${code} in "${path}".`);
  }
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
};

const escapeAttribute = (text: string, path: string) => escapeText(text, path).replace(/"/g, "&quot;").replace(/\r/g, "&#13;").replace(/\n/g, "&#10;").replace(/\t/g, "&#9;");

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const scalarText = (value: unknown) => (value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value));

const writeElement = (name: string, value: unknown, pad: string, step: string, lines: string[]) => {
  if (Array.isArray(value)) {
    // An empty list keeps its key as an empty element, so the key does not vanish.
    if (value.length === 0) lines.push(`${pad}<${checkName(name)}/>`);
    for (const item of value) {
      // An array in an array keeps its level with an element that holds <item> children.
      if (Array.isArray(item)) writeElement(name, { item }, pad, step, lines);
      else writeElement(name, item, pad, step, lines);
    }
    return;
  }
  const tag = checkName(name);
  if (!isObject(value)) {
    const text = escapeText(scalarText(value), name);
    lines.push(text ? `${pad}<${tag}>${text}</${tag}>` : `${pad}<${tag}/>`);
    return;
  }
  let attributes = "";
  let text = "";
  const children: [string, unknown][] = [];
  for (const [key, item] of Object.entries(value)) {
    if (key === "#text") {
      if (isObject(item) || Array.isArray(item)) throw new ConversionError(`"#text" in "${name}" needs a text value.`);
      text = escapeText(scalarText(item), name);
    } else if (key.startsWith("@")) {
      if (isObject(item) || Array.isArray(item)) throw new ConversionError(`"${key}" needs a text value, because it becomes an attribute.`);
      attributes += ` ${checkName(key.slice(1))}="${escapeAttribute(scalarText(item), key)}"`;
    } else children.push([key, item]);
  }
  if (!children.length) {
    lines.push(text ? `${pad}<${tag}${attributes}>${text}</${tag}>` : `${pad}<${tag}${attributes}/>`);
    return;
  }
  lines.push(`${pad}<${tag}${attributes}>`);
  if (text) lines.push(`${pad}${step}${text}`);
  for (const [key, item] of children) writeElement(key, item, pad + step, step, lines);
  lines.push(`${pad}</${tag}>`);
};

const isSingleRoot = (value: unknown): value is Record<string, unknown> => {
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && !keys[0].startsWith("@") && keys[0] !== "#text" && !Array.isArray(value[keys[0]]);
};

/** Writes data as indented XML with a declaration. Data without one root key goes in <root>. */
export function valueToXml(value: unknown, indent: number): XmlResult<string> {
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>'];
  const step = " ".repeat(indent);
  const notes: string[] = [];
  if (isSingleRoot(value)) {
    const [key] = Object.keys(value);
    writeElement(key, value[key], "", step, lines);
  } else {
    notes.push(XML_ROOT_NOTE);
    writeElement("root", Array.isArray(value) ? { item: value } : value, "", step, lines);
  }
  return { value: `${lines.join("\n")}\n`, notes };
}

const HTML_ROOTS = new Set(["html", "head", "body", "div", "span", "p", "a", "ul", "ol", "li", "table", "tr", "td", "th", "section", "article", "main", "nav", "header", "footer", "form", "button", "input", "img", "h1", "h2", "h3", "h4", "h5", "h6", "br", "script", "style", "template", "label", "select", "textarea", "pre", "code", "em", "strong", "b", "i"]);

/** True when the text is well-formed XML and its root is not a common HTML element. */
export function looksLikeXml(text: string): boolean {
  if (!text.startsWith("<")) return false;
  try {
    const document = parseXml(text);
    // An XML declaration is a sure sign. Without one, a fragment such as <div>x</div> is more likely HTML.
    return text.startsWith("<?xml") || !HTML_ROOTS.has(document.documentElement.nodeName.toLowerCase());
  } catch {
    return false;
  }
}
