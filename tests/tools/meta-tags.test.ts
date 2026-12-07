import { describe, expect, it } from "vitest";
import { EMPTY_META_FIELDS, buildMetaTags, metaWarnings, parseMetaTags, type MetaFields } from "@/utils/meta-tags";

const FULL: MetaFields = {
  title: "Ship faster",
  description: "A short page description.",
  url: "https://example.com/blog/ship",
  siteName: "Example",
  image: "https://example.com/og.png",
  imageAlt: "A rocket",
  imageWidth: "1200",
  imageHeight: "630",
  type: "article",
  publishedTime: "2026-12-07T09:00:00Z",
  locale: "en_US",
  twitterCard: "summary_large_image",
  twitterSite: "@example",
  themeColor: "#0f172a",
  canonical: true,
  robots: "noindex, follow",
};

const fields = (patch: Partial<MetaFields>): MetaFields => ({ ...EMPTY_META_FIELDS, ...patch });

describe("buildMetaTags", () => {
  it("writes the SEO, Open Graph, and Twitter tags", () => {
    const html = buildMetaTags(FULL);
    expect(html).toContain("<title>Ship faster</title>");
    expect(html).toContain('<meta name="description" content="A short page description.">');
    expect(html).toContain('<meta property="og:title" content="Ship faster">');
    expect(html).toContain('<meta property="og:image" content="https://example.com/og.png">');
    expect(html).toContain('<meta property="og:image:alt" content="A rocket">');
    expect(html).toContain('<meta property="og:image:width" content="1200">');
    expect(html).toContain('<meta property="article:published_time" content="2026-12-07T09:00:00Z">');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
    expect(html).toContain('<meta name="twitter:image:alt" content="A rocket">');
    expect(html).toContain('<link rel="canonical" href="https://example.com/blog/ship">');
  });

  it("writes one tag per line", () => {
    const lines = buildMetaTags(FULL).split("\n").filter((line) => line && !line.startsWith("<!--"));
    for (const line of lines) expect(line).toMatch(/^<(title|meta|link)\b.*>$/);
  });

  it("escapes quotes and angle brackets", () => {
    const html = buildMetaTags(fields({ title: `Say "hi" <b> & go` }));
    expect(html).toContain("<title>Say &quot;hi&quot; &lt;b&gt; &amp; go</title>");
    expect(html).toContain('content="Say &quot;hi&quot; &lt;b&gt; &amp; go"');
  });

  it("skips empty fields", () => {
    const html = buildMetaTags(fields({ title: "Only a title" }));
    expect(html).not.toContain("og:image");
    expect(html).not.toContain("twitter:image");
    expect(html).not.toContain('name="description"');
    expect(html).not.toContain("canonical");
    expect(html).not.toContain("theme-color");
  });

  it("writes article fields only for the article type", () => {
    expect(buildMetaTags({ ...FULL, type: "website" })).not.toContain("article:published_time");
  });

  it("adds @ to the Twitter account", () => {
    expect(buildMetaTags(fields({ twitterSite: "example" }))).toContain('<meta name="twitter:site" content="@example">');
  });
});

describe("metaWarnings", () => {
  it("returns no warnings for good fields", () => {
    expect(metaWarnings(FULL)).toEqual([]);
  });

  it("warns about a long title and a relative image path", () => {
    const warnings = metaWarnings(fields({ title: "x".repeat(70), image: "/og.png" }));
    expect(warnings).toEqual(expect.arrayContaining([expect.stringMatching(/70 characters/), expect.stringMatching(/image URL/i)]));
  });

  it("warns about a long description and a relative page URL", () => {
    const warnings = metaWarnings(fields({ description: "y".repeat(170), url: "example.com/page" }));
    expect(warnings).toEqual(expect.arrayContaining([expect.stringMatching(/170 characters/), expect.stringMatching(/page URL/i)]));
  });

  it("warns when a large image card has no image", () => {
    expect(metaWarnings(fields({ title: "T", twitterCard: "summary_large_image" }))).toEqual([expect.stringMatching(/large image card/i)]);
    expect(metaWarnings(fields({ title: "T", twitterCard: "summary" }))).toEqual([]);
  });

  it("warns about an image size that is not a number", () => {
    expect(metaWarnings(fields({ image: "https://e.com/a.png", imageWidth: "wide" }))).toEqual([expect.stringMatching(/width/i)]);
  });
});

describe("parseMetaTags", () => {
  it("reads back every field that buildMetaTags wrote", () => {
    expect(parseMetaTags(buildMetaTags(FULL))).toEqual(FULL);
  });

  it("reads tags from a full page and falls back to Twitter tags", () => {
    const parsed = parseMetaTags(`<!doctype html><html><head>
      <META NAME="Twitter:Title" CONTENT="From Twitter">
      <meta name="twitter:image" content="https://e.com/t.png">
      <meta property="og:type" content="video.movie">
    </head><body><p>Hi</p></body></html>`);
    expect(parsed.title).toBe("From Twitter");
    expect(parsed.image).toBe("https://e.com/t.png");
    expect(parsed.type).toBeUndefined();
    expect(parsed.canonical).toBe(false);
  });

  it("returns only canonical for HTML without tags", () => {
    expect(parseMetaTags("<p>No head here</p>")).toEqual({ canonical: false });
  });

  it("does not run scripts or load images from the parsed HTML", () => {
    const before = document.querySelectorAll("img, script").length;
    parseMetaTags(`<title>T</title><img src="https://e.com/x.png" onerror="window.__hit = 1"><script>window.__hit = 1</script>`);
    expect(document.querySelectorAll("img, script").length).toBe(before);
    expect((window as unknown as { __hit?: number }).__hit).toBeUndefined();
  });
});
