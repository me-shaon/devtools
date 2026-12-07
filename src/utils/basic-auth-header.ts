/** An "Authorization: Basic <token>" header or a "Basic <token>" value. Test it on trimmed text. */
export const BASIC_AUTH_HEADER = /^(authorization:\s*)?basic\s+((?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?|(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=))$/i;

/** True when the text is a Basic auth header whose token decodes to "user:password". */
export function isBasicAuthHeader(text: string): boolean {
  const match = BASIC_AUTH_HEADER.exec(text);
  if (!match) return false;
  try {
    return atob(match[2]).includes(":");
  } catch {
    return false;
  }
}
