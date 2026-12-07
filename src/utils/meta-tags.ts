/**
 * Builds and reads the <head> tags for search results and social link cards
 * (SEO, Open Graph, and Twitter). Pure string work, no network.
 */

export const META_TYPES = ["website", "article", "product", "profile"] as const;
export const TWITTER_CARDS = ["summary", "summary_large_image"] as const;
export const ROBOTS = ["index, follow", "noindex, nofollow", "noindex, follow"] as const;

export type MetaType = (typeof META_TYPES)[number];
export type TwitterCard = (typeof TWITTER_CARDS)[number];
export type Robots = (typeof ROBOTS)[number];

export interface MetaFields {
  title: string;
  description: string;
  url: string;
  siteName: string;
  image: string;
  imageAlt: string;
  imageWidth: string;
  imageHeight: string;
  type: MetaType;
  /** article:published_time. Written only for the article type. */
  publishedTime: string;
  locale: string;
  twitterCard: TwitterCard;
  twitterSite: string;
  themeColor: string;
  canonical: boolean;
  robots: Robots;
}

export const EMPTY_META_FIELDS: MetaFields = {
  title: "",
  description: "",
  url: "",
  siteName: "",
  image: "",
  imageAlt: "",
  imageWidth: "",
  imageHeight: "",
  type: "website",
  publishedTime: "",
  locale: "",
  twitterCard: "summary_large_image",
  twitterSite: "",
  themeColor: "",
  canonical: true,
  robots: "index, follow",
};

/** Search results cut titles and descriptions near these lengths. */
export const TITLE_LIMIT = 60;
export const DESCRIPTION_LIMIT = 160;

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const twitterHandle = (value: string) => (value && !value.startsWith("@") ? `@${value}` : value);

/** The <head> tags for the fields, one per line. Empty fields give no tag. */
export function buildMetaTags(fields: MetaFields): string {
  const f = Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]),
  ) as MetaFields;
  const lines: string[] = [];
  const meta = (attr: "name" | "property", key: string, value: string) => {
    if (value) lines.push(`<meta ${attr}="${key}" content="${escapeHtml(value)}">`);
  };

  if (f.title) lines.push(`<title>${escapeHtml(f.title)}</title>`);
  meta("name", "description", f.description);
  meta("name", "robots", f.robots);
  meta("name", "theme-color", f.themeColor);
  if (f.canonical && f.url) lines.push(`<link rel="canonical" href="${escapeHtml(f.url)}">`);

  lines.push("", "<!-- Open Graph -->");
  meta("property", "og:type", f.type);
  meta("property", "og:url", f.url);
  meta("property", "og:title", f.title);
  meta("property", "og:description", f.description);
  meta("property", "og:site_name", f.siteName);
  meta("property", "og:locale", f.locale);
  if (f.image) {
    meta("property", "og:image", f.image);
    meta("property", "og:image:alt", f.imageAlt);
    meta("property", "og:image:width", f.imageWidth);
    meta("property", "og:image:height", f.imageHeight);
  }
  if (f.type === "article") meta("property", "article:published_time", f.publishedTime);

  lines.push("", "<!-- Twitter -->");
  meta("name", "twitter:card", f.twitterCard);
  meta("name", "twitter:site", twitterHandle(f.twitterSite));
  meta("name", "twitter:title", f.title);
  meta("name", "twitter:description", f.description);
  if (f.image) {
    meta("name", "twitter:image", f.image);
    meta("name", "twitter:image:alt", f.imageAlt);
  }
  return lines.join("\n");
}

const isAbsoluteUrl = (value: string) => {
  try {
    const { protocol } = new URL(value);
    return protocol === "https:" || protocol === "http:";
  } catch {
    return false;
  }
};

/** Problems that make search results or link cards look wrong. */
export function metaWarnings(fields: MetaFields): string[] {
  const warnings: string[] = [];
  const title = fields.title.trim();
  const description = fields.description.trim();
  const url = fields.url.trim();
  const image = fields.image.trim();

  if (title.length > TITLE_LIMIT) warnings.push(`The title has ${title.length} characters. Search results show about ${TITLE_LIMIT}.`);
  if (description.length > DESCRIPTION_LIMIT) {
    warnings.push(`The description has ${description.length} characters. Search results show about ${DESCRIPTION_LIMIT}.`);
  }
  if (url && !isAbsoluteUrl(url)) warnings.push("The page URL must be absolute, for example https://example.com/page.");
  if (image && !isAbsoluteUrl(image)) warnings.push("The image URL must be absolute. Social sites cannot read a relative path.");
  if (!image && fields.twitterCard === "summary_large_image") warnings.push("A large image card needs an image URL.");
  if (image) {
    for (const [name, value] of [["width", fields.imageWidth], ["height", fields.imageHeight]] as const) {
      if (value.trim() && !/^[1-9]\d*$/.test(value.trim())) warnings.push(`The image ${name} must be a whole number of pixels.`);
    }
  }
  return warnings;
}

const oneOf = <T extends string>(list: readonly T[], value: string | undefined): T | undefined =>
  list.find((item) => item === value);

/**
 * Reads the fields from existing HTML. DOMParser makes an inert document:
 * it does not run scripts or load images, and nothing enters the live page.
 */
export function parseMetaTags(html: string): Partial<MetaFields> {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const tags = new Map<string, string>();
  doc.querySelectorAll("meta").forEach((element) => {
    const key = (element.getAttribute("property") ?? element.getAttribute("name") ?? "").trim().toLowerCase();
    const content = element.getAttribute("content");
    if (key && content !== null && !tags.has(key)) tags.set(key, content.trim());
  });
  const get = (...keys: string[]) => keys.map((key) => tags.get(key)).find((value) => value);
  const canonical = doc.querySelector('link[rel~="canonical" i]')?.getAttribute("href")?.trim() || undefined;
  const robots = tags.get("robots")?.toLowerCase().split(",").map((part) => part.trim()).join(", ");
  const twitterSite = get("twitter:site");

  const parsed: Partial<MetaFields> = {
    title: doc.querySelector("title")?.textContent?.trim() || get("og:title", "twitter:title"),
    description: get("description", "og:description", "twitter:description"),
    url: canonical ?? get("og:url"),
    siteName: get("og:site_name"),
    image: get("og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src"),
    imageAlt: get("og:image:alt", "twitter:image:alt"),
    imageWidth: get("og:image:width"),
    imageHeight: get("og:image:height"),
    type: oneOf(META_TYPES, tags.get("og:type")),
    publishedTime: get("article:published_time"),
    locale: get("og:locale"),
    twitterCard: oneOf(TWITTER_CARDS, tags.get("twitter:card")),
    twitterSite: twitterSite ? twitterHandle(twitterSite) : undefined,
    themeColor: get("theme-color"),
    canonical: canonical !== undefined,
    robots: oneOf(ROBOTS, robots),
  };
  return Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined)) as Partial<MetaFields>;
}
