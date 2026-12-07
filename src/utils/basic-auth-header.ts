/** An "Authorization: Basic <token>" header or a "Basic <token>" value. Test it on trimmed text. */
export const BASIC_AUTH_HEADER = /^(authorization:\s*)?basic\s+[A-Za-z0-9+/=]+$/i;
