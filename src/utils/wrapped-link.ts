/**
 * The host and path shape of a redirect wrapper link (Safe Links, URL Defense, and similar).
 * The clipboard detector imports this file, so it holds no decoding logic.
 */
const WRAPPED_LINK =
  /^https?:\/\/(?:[a-z0-9-]+\.safelinks\.protection\.outlook\.com(?=[/?#:]|$)|urldefense(?:\.proofpoint)?\.com\/v[123]\/|(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?\/url\?|lm?\.facebook\.com\/l\.php\?|slack-redir\.net\/link\?|(?:www\.)?linkedin\.com\/redir\/redirect\?|protect-[a-z0-9-]+\.mimecast\.com\/s\/)/i;

/** True when the text starts like a known wrapped link. */
export const looksLikeWrappedLink = (text: string) => WRAPPED_LINK.test(text.trim());
