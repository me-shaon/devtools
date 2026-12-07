/** One HTTP status code with its meaning, spec section, and a common cause. */
export interface HttpStatus {
  code: number;
  /** The registered reason phrase, or the vendor's name for an unofficial code. */
  name: string;
  /** One short line: what the code means. */
  summary: string;
  /** One or two plain sentences with a common cause or fix. */
  details: string;
  /** The defining RFC section, for example "RFC 9110 §15.5.5". */
  spec: string;
  /** The reason phrase in an older RFC, when it changed. */
  formerly?: string;
  /** A client can send the same request again later. */
  retry?: boolean;
  /** Caches can store the response without explicit freshness headers (RFC 9110 §15.1). */
  cacheable?: boolean;
  /** The vendor or server that uses an unregistered code. */
  unofficial?: string;
}

export type StatusClass = "Informational" | "Success" | "Redirection" | "Client error" | "Server error";

const CLASSES: readonly StatusClass[] = ["Informational", "Success", "Redirection", "Client error", "Server error"];

/** The class of a status code, from its first digit. */
export function statusClass(code: number): StatusClass {
  return CLASSES[Math.min(4, Math.max(0, Math.floor(code / 100) - 1))];
}

export const HTTP_STATUSES: readonly HttpStatus[] = [
  // 1xx
  {
    code: 100,
    name: "Continue",
    summary: "The server got the request headers. The client can send the body.",
    details: "A client that sends \"Expect: 100-continue\" waits for this before it uploads a large body. Most clients handle it for you.",
    spec: "RFC 9110 §15.2.1",
  },
  {
    code: 101,
    name: "Switching Protocols",
    summary: "The server switches to the protocol in the Upgrade header.",
    details: "You see this when a WebSocket connection opens. If a proxy drops the Upgrade header, the switch fails.",
    spec: "RFC 9110 §15.2.2",
  },
  {
    code: 102,
    name: "Processing",
    summary: "The server works on a long WebDAV request and has no response yet.",
    details: "It stops the client from timing out. RFC 4918 removed it from WebDAV, but the code stays registered.",
    spec: "RFC 2518 §10.1",
  },
  {
    code: 103,
    name: "Early Hints",
    summary: "Link headers that the client can use before the final response.",
    details: "Browsers use the hints to preload or preconnect while the server builds the page. The final response follows.",
    spec: "RFC 8297 §2",
  },
  // 2xx
  {
    code: 200,
    name: "OK",
    summary: "The request worked.",
    details: "The body holds the result. For GET it is the resource. For POST it is often the result of the action.",
    spec: "RFC 9110 §15.3.1",
    cacheable: true,
  },
  {
    code: 201,
    name: "Created",
    summary: "The request created a new resource.",
    details: "The Location header usually points to the new resource. APIs send it after a successful POST or PUT.",
    spec: "RFC 9110 §15.3.2",
  },
  {
    code: 202,
    name: "Accepted",
    summary: "The server accepted the request but has not finished it.",
    details: "Use it for queued or background work. Give the client a way to check the status later.",
    spec: "RFC 9110 §15.3.3",
  },
  {
    code: 203,
    name: "Non-Authoritative Information",
    summary: "A proxy changed the response from the origin server.",
    details: "A transforming proxy sends this in place of 200. For example, it compressed images or removed headers.",
    spec: "RFC 9110 §15.3.4",
    cacheable: true,
  },
  {
    code: 204,
    name: "No Content",
    summary: "The request worked and there is no body.",
    details: "APIs send it after DELETE or a save. Do not send a body with it, or some clients read it as the next response.",
    spec: "RFC 9110 §15.3.5",
    cacheable: true,
  },
  {
    code: 205,
    name: "Reset Content",
    summary: "The request worked. The client should reset the form or view.",
    details: "It tells the client to clear the input that it sent. Browsers rarely act on it.",
    spec: "RFC 9110 §15.3.6",
  },
  {
    code: 206,
    name: "Partial Content",
    summary: "The body holds only the byte ranges that the client asked for.",
    details: "You see it for resumed downloads and video seeking. The Content-Range header tells which bytes came back.",
    spec: "RFC 9110 §15.3.7",
    cacheable: true,
  },
  {
    code: 207,
    name: "Multi-Status",
    summary: "An XML body holds a separate status for each resource.",
    details: "WebDAV sends it when one request acts on many resources. Read the status of each item in the body.",
    spec: "RFC 4918 §11.1",
  },
  {
    code: 208,
    name: "Already Reported",
    summary: "This resource was already listed earlier in the same Multi-Status response.",
    details: "WebDAV uses it to avoid listing a resource twice when bindings make loops.",
    spec: "RFC 5842 §7.1",
  },
  {
    code: 226,
    name: "IM Used",
    summary: "The body is the result of instance manipulations on the resource.",
    details: "It belongs to delta encoding, where the server sends only the changes. Few servers support it.",
    spec: "RFC 3229 §10.4.1",
  },
  // 3xx
  {
    code: 300,
    name: "Multiple Choices",
    summary: "The resource has more than one representation to choose from.",
    details: "The server can suggest one in the Location header. Browsers do not choose for you, so it is rare on the web.",
    spec: "RFC 9110 §15.4.1",
    cacheable: true,
  },
  {
    code: 301,
    name: "Moved Permanently",
    summary: "The resource has a new permanent URL in the Location header.",
    details: "Browsers and search engines remember the new URL. Clients can change POST to GET, so use 308 to keep the method.",
    spec: "RFC 9110 §15.4.2",
    cacheable: true,
  },
  {
    code: 302,
    name: "Found",
    summary: "The resource is at another URL for now.",
    details: "Clients can change POST to GET when they follow it. Use 307 to keep the method and body.",
    spec: "RFC 9110 §15.4.3",
  },
  {
    code: 303,
    name: "See Other",
    summary: "Get the result from the URL in the Location header with GET.",
    details: "Send it after a form POST so that a page reload does not send the form again.",
    spec: "RFC 9110 §15.4.4",
  },
  {
    code: 304,
    name: "Not Modified",
    summary: "The cached copy is still valid. There is no body.",
    details: "The client sent If-None-Match or If-Modified-Since, and the resource did not change. The client uses its cached copy.",
    spec: "RFC 9110 §15.4.5",
  },
  {
    code: 305,
    name: "Use Proxy",
    summary: "Deprecated. The resource had to be fetched through a proxy.",
    details: "Clients ignore it for security reasons. Do not send it.",
    spec: "RFC 9110 §15.4.6",
  },
  {
    code: 306,
    name: "(Unused)",
    summary: "Reserved. Not in use.",
    details: "An early draft called it \"Switch Proxy\". The code stays reserved so that nothing else uses it.",
    spec: "RFC 9110 §15.4.7",
  },
  {
    code: 307,
    name: "Temporary Redirect",
    summary: "The resource is at another URL for now. Keep the method and body.",
    details: "Unlike 302, the client must repeat a POST as a POST. Browsers also show it for HSTS upgrades to HTTPS.",
    spec: "RFC 9110 §15.4.8",
  },
  {
    code: 308,
    name: "Permanent Redirect",
    summary: "The resource has a new permanent URL. Keep the method and body.",
    details: "It is 301 without the change from POST to GET. RFC 7538 first defined it.",
    spec: "RFC 9110 §15.4.9",
    cacheable: true,
  },
  // 4xx
  {
    code: 400,
    name: "Bad Request",
    summary: "The server cannot read the request.",
    details: "Common causes are bad JSON, a missing field, or a malformed header. Check the body and the Content-Type.",
    spec: "RFC 9110 §15.5.1",
  },
  {
    code: 401,
    name: "Unauthorized",
    summary: "The request has no valid credentials.",
    details: "The token is missing, expired, or wrong. The WWW-Authenticate header says which scheme the server expects.",
    spec: "RFC 9110 §15.5.2",
  },
  {
    code: 402,
    name: "Payment Required",
    summary: "Reserved for future use.",
    details: "There is no standard meaning. Some APIs send it when a plan limit is reached or a payment failed.",
    spec: "RFC 9110 §15.5.3",
  },
  {
    code: 403,
    name: "Forbidden",
    summary: "The server knows who you are but does not allow the request.",
    details: "Logging in again does not help. Check the user's roles, file permissions, or an IP or WAF rule.",
    spec: "RFC 9110 §15.5.4",
  },
  {
    code: 404,
    name: "Not Found",
    summary: "The server has nothing at this URL.",
    details: "Check the path for typos and a missing or extra trailing slash. Some servers send 404 in place of 403 to hide a resource.",
    spec: "RFC 9110 §15.5.5",
    cacheable: true,
  },
  {
    code: 405,
    name: "Method Not Allowed",
    summary: "The URL exists but does not accept this method.",
    details: "For example, a POST to a read-only route. The Allow header lists the methods that work.",
    spec: "RFC 9110 §15.5.6",
    cacheable: true,
  },
  {
    code: 406,
    name: "Not Acceptable",
    summary: "The server has no representation that matches the Accept headers.",
    details: "The client asked for a format or language that the server cannot send. Loosen the Accept header.",
    spec: "RFC 9110 §15.5.7",
  },
  {
    code: 407,
    name: "Proxy Authentication Required",
    summary: "The proxy needs credentials before it forwards the request.",
    details: "Set the proxy user and password in the client. The Proxy-Authenticate header says which scheme to use.",
    spec: "RFC 9110 §15.5.8",
  },
  {
    code: 408,
    name: "Request Timeout",
    summary: "The client did not send the full request in time.",
    details: "The server closed an idle or slow connection. Send the request again on a new connection.",
    spec: "RFC 9110 §15.5.9",
    retry: true,
  },
  {
    code: 409,
    name: "Conflict",
    summary: "The request conflicts with the current state of the resource.",
    details: "Common causes are an edit to an old version or a duplicate unique key. Get the latest state and try again.",
    spec: "RFC 9110 §15.5.10",
  },
  {
    code: 410,
    name: "Gone",
    summary: "The resource was removed on purpose and will not come back.",
    details: "Unlike 404, it is permanent. Search engines drop the URL faster.",
    spec: "RFC 9110 §15.5.11",
    cacheable: true,
  },
  {
    code: 411,
    name: "Length Required",
    summary: "The request needs a Content-Length header.",
    details: "The server does not accept a body without a known length. Send Content-Length, or stop chunked encoding.",
    spec: "RFC 9110 §15.5.12",
  },
  {
    code: 412,
    name: "Precondition Failed",
    summary: "A condition in the request headers is false.",
    details: "An If-Match or If-Unmodified-Since check failed, so someone else changed the resource. Get it again before you write.",
    spec: "RFC 9110 §15.5.13",
  },
  {
    code: 413,
    name: "Content Too Large",
    summary: "The request body is larger than the server allows.",
    details: "Upload limits in nginx (client_max_body_size) or the app often cause it. Raise the limit or send a smaller body.",
    spec: "RFC 9110 §15.5.14",
    formerly: "Payload Too Large",
  },
  {
    code: 414,
    name: "URI Too Long",
    summary: "The URL is longer than the server allows.",
    details: "Long query strings cause it, often from a redirect loop or big GET filters. Move the data into a POST body.",
    spec: "RFC 9110 §15.5.15",
    cacheable: true,
  },
  {
    code: 415,
    name: "Unsupported Media Type",
    summary: "The server does not accept the format of the body.",
    details: "The Content-Type header is wrong or missing. For example, the API expects application/json and got form data.",
    spec: "RFC 9110 §15.5.16",
  },
  {
    code: 416,
    name: "Range Not Satisfiable",
    summary: "The requested byte range is outside the resource.",
    details: "The Range header asks for bytes past the end. The file may have changed since a download started.",
    spec: "RFC 9110 §15.5.17",
  },
  {
    code: 417,
    name: "Expectation Failed",
    summary: "The server cannot meet the Expect header.",
    details: "Usually a proxy does not support \"Expect: 100-continue\". Send the request without that header.",
    spec: "RFC 9110 §15.5.18",
  },
  {
    code: 418,
    name: "I'm a teapot",
    summary: "An April Fools' joke from the coffee pot protocol.",
    details: "RFC 2324 and RFC 7168 define it for a teapot asked to brew coffee. RFC 9110 reserves the code because some servers use it.",
    spec: "RFC 2324 §2.3.2",
  },
  {
    code: 419,
    name: "Page Expired",
    summary: "The CSRF token is missing or expired.",
    details: "The session ended or the form is old. Reload the page to get a new token.",
    spec: "Unofficial",
    unofficial: "Laravel",
  },
  {
    code: 420,
    name: "Enhance Your Calm",
    summary: "The client sent too many requests.",
    details: "The old Twitter API sent it for rate limits. New APIs send 429.",
    spec: "Unofficial",
    unofficial: "Twitter",
  },
  {
    code: 421,
    name: "Misdirected Request",
    summary: "This server cannot answer for the host in the request.",
    details: "A reused HTTP/2 connection or a TLS certificate for many hosts can send the request to the wrong server. Retry on a new connection.",
    spec: "RFC 9110 §15.5.20",
  },
  {
    code: 422,
    name: "Unprocessable Content",
    summary: "The server can read the body, but the data is not valid.",
    details: "Validation errors cause it, for example a bad email or a value out of range. The body usually lists the fields.",
    spec: "RFC 9110 §15.5.21",
    formerly: "Unprocessable Entity",
  },
  {
    code: 423,
    name: "Locked",
    summary: "The resource is locked.",
    details: "A WebDAV client holds a lock on the file. Wait for the lock to end, or send the lock token.",
    spec: "RFC 4918 §11.3",
  },
  {
    code: 424,
    name: "Failed Dependency",
    summary: "The request failed because an earlier action failed.",
    details: "In WebDAV, one action of a batch failed, so the server did not run this one.",
    spec: "RFC 4918 §11.4",
  },
  {
    code: 425,
    name: "Too Early",
    summary: "The server does not want to process a request that could be replayed.",
    details: "The client sent the request in TLS early data (0-RTT). Send it again after the handshake completes.",
    spec: "RFC 8470 §5.2",
    retry: true,
  },
  {
    code: 426,
    name: "Upgrade Required",
    summary: "The client must switch to another protocol.",
    details: "The Upgrade header names the protocol, for example a newer HTTP version or TLS.",
    spec: "RFC 9110 §15.5.22",
  },
  {
    code: 428,
    name: "Precondition Required",
    summary: "The server needs a conditional request.",
    details: "Send If-Match with the ETag that you read. This stops two clients from overwriting each other's changes.",
    spec: "RFC 6585 §3",
  },
  {
    code: 429,
    name: "Too Many Requests",
    summary: "The client sent too many requests in a given time.",
    details: "A rate limit was reached. Wait for the time in the Retry-After header, then retry with backoff.",
    spec: "RFC 6585 §4",
    retry: true,
  },
  {
    code: 431,
    name: "Request Header Fields Too Large",
    summary: "The request headers are too large.",
    details: "Large or many cookies are the usual cause. Clear cookies for the site, or raise the header limit on the server.",
    spec: "RFC 6585 §5",
  },
  {
    code: 444,
    name: "No Response",
    summary: "The server closed the connection without a response.",
    details: "An nginx rule sends it to drop unwanted requests. Clients never see the code. They see a closed connection.",
    spec: "Unofficial",
    unofficial: "nginx",
  },
  {
    code: 451,
    name: "Unavailable For Legal Reasons",
    summary: "The server cannot show the resource for legal reasons.",
    details: "A court order, a government block, or a takedown request applies. The body should say who demands the block.",
    spec: "RFC 7725 §3",
  },
  {
    code: 494,
    name: "Request Header Too Large",
    summary: "The request headers are larger than nginx allows.",
    details: "Large cookies or tokens cause it. Raise large_client_header_buffers, or send smaller headers.",
    spec: "Unofficial",
    unofficial: "nginx",
  },
  {
    code: 495,
    name: "SSL Certificate Error",
    summary: "The client certificate is not valid.",
    details: "nginx checks client certificates for mutual TLS. The certificate expired, or no trusted CA signed it.",
    spec: "Unofficial",
    unofficial: "nginx",
  },
  {
    code: 496,
    name: "SSL Certificate Required",
    summary: "The client did not send a certificate.",
    details: "The server needs mutual TLS. Configure the client with its certificate and key.",
    spec: "Unofficial",
    unofficial: "nginx",
  },
  {
    code: 497,
    name: "HTTP Request Sent to HTTPS Port",
    summary: "A plain HTTP request reached an HTTPS port.",
    details: "The URL uses http:// with the TLS port. Use https://, or redirect the code with an error_page rule.",
    spec: "Unofficial",
    unofficial: "nginx",
  },
  {
    code: 499,
    name: "Client Closed Request",
    summary: "The client closed the connection before the response.",
    details: "nginx logs it when a user leaves the page or a client times out. A slow upstream is a common cause.",
    spec: "Unofficial",
    unofficial: "nginx",
  },
  // 5xx
  {
    code: 500,
    name: "Internal Server Error",
    summary: "The server hit an error that it did not expect.",
    details: "An unhandled exception in the app is the usual cause. Check the server logs for the stack trace.",
    spec: "RFC 9110 §15.6.1",
  },
  {
    code: 501,
    name: "Not Implemented",
    summary: "The server does not support the method.",
    details: "The server does not know the method at all, for example a custom method. Compare it with 405, where the route exists.",
    spec: "RFC 9110 §15.6.2",
    cacheable: true,
  },
  {
    code: 502,
    name: "Bad Gateway",
    summary: "A gateway or proxy got an invalid response from the upstream server.",
    details: "The upstream process crashed or the proxy points to the wrong port. Check that the upstream runs and listens.",
    spec: "RFC 9110 §15.6.3",
    retry: true,
  },
  {
    code: 503,
    name: "Service Unavailable",
    summary: "The server cannot handle the request now.",
    details: "The server is overloaded or down for maintenance. Wait for the Retry-After time, then try again.",
    spec: "RFC 9110 §15.6.4",
    retry: true,
  },
  {
    code: 504,
    name: "Gateway Timeout",
    summary: "A gateway or proxy did not get an upstream response in time.",
    details: "The upstream is slow or stuck. Raise the proxy timeout, or make the slow request faster.",
    spec: "RFC 9110 §15.6.5",
    retry: true,
  },
  {
    code: 505,
    name: "HTTP Version Not Supported",
    summary: "The server does not support the HTTP version of the request.",
    details: "A client or proxy sent a version that the server does not speak. Try HTTP/1.1.",
    spec: "RFC 9110 §15.6.6",
  },
  {
    code: 506,
    name: "Variant Also Negotiates",
    summary: "The server's content negotiation setup has a loop.",
    details: "A chosen variant is set up to negotiate again. It is a server configuration error.",
    spec: "RFC 2295 §8.1",
  },
  {
    code: 507,
    name: "Insufficient Storage",
    summary: "The server has no space to store the request.",
    details: "A WebDAV upload filled the disk or the user's quota. Free space, then try again.",
    spec: "RFC 4918 §11.5",
  },
  {
    code: 508,
    name: "Loop Detected",
    summary: "The server found an infinite loop in the request.",
    details: "A WebDAV request with Depth: infinity met a binding loop, so the server stopped.",
    spec: "RFC 5842 §7.2",
  },
  {
    code: 510,
    name: "Not Extended",
    summary: "The request needs an HTTP extension that it did not declare.",
    details: "It belongs to the HTTP Extension Framework, which is now historic. You will rarely see it.",
    spec: "RFC 2774 §7",
  },
  {
    code: 511,
    name: "Network Authentication Required",
    summary: "The client must log in to the network first.",
    details: "A captive portal on hotel or airport Wi-Fi sends it. Open a browser and log in to the portal.",
    spec: "RFC 6585 §6",
  },
  {
    code: 520,
    name: "Web Server Returned an Unknown Error",
    summary: "The origin server sent an empty or unexpected response to Cloudflare.",
    details: "The origin crashed, reset the connection, or sent headers that are too large. Check the origin logs.",
    spec: "Unofficial",
    unofficial: "Cloudflare",
  },
  {
    code: 521,
    name: "Web Server Is Down",
    summary: "The origin server refused the connection from Cloudflare.",
    details: "The web server is not running, or a firewall blocks Cloudflare IP ranges.",
    spec: "Unofficial",
    unofficial: "Cloudflare",
  },
  {
    code: 522,
    name: "Connection Timed Out",
    summary: "Cloudflare could not open a TCP connection to the origin in time.",
    details: "The origin is overloaded, or a firewall drops the packets. Check that the origin allows Cloudflare IPs.",
    spec: "Unofficial",
    unofficial: "Cloudflare",
    retry: true,
  },
  {
    code: 523,
    name: "Origin Is Unreachable",
    summary: "Cloudflare cannot reach the origin server.",
    details: "The DNS record points to a wrong IP address, or a network route is down.",
    spec: "Unofficial",
    unofficial: "Cloudflare",
  },
  {
    code: 524,
    name: "A Timeout Occurred",
    summary: "The origin accepted the connection but did not respond in time.",
    details: "Cloudflare waits about 100 seconds by default. Move long jobs to a background task.",
    spec: "Unofficial",
    unofficial: "Cloudflare",
    retry: true,
  },
  {
    code: 525,
    name: "SSL Handshake Failed",
    summary: "The TLS handshake between Cloudflare and the origin failed.",
    details: "The origin has no certificate, or it does not support the TLS versions and ciphers in use.",
    spec: "Unofficial",
    unofficial: "Cloudflare",
  },
  {
    code: 526,
    name: "Invalid SSL Certificate",
    summary: "The origin certificate is not valid.",
    details: "In Full (strict) mode the origin certificate must be valid. It expired, does not match the host, or is self-signed.",
    spec: "Unofficial",
    unofficial: "Cloudflare",
  },
  {
    code: 527,
    name: "Railgun Error",
    summary: "The connection between Cloudflare and the Railgun server failed.",
    details: "Railgun was retired in 2024, so new sites do not see this code.",
    spec: "Unofficial",
    unofficial: "Cloudflare",
  },
];

/**
 * Finds status codes. A number matches as a code prefix ("40" gives 400 to 409),
 * "4xx" matches a class, and other text matches the name, summary, former name,
 * or vendor without case. An empty query returns all codes.
 */
export function searchStatuses(query: string): HttpStatus[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...HTTP_STATUSES];
  if (/^\d{1,3}$/.test(q)) return HTTP_STATUSES.filter((s) => String(s.code).startsWith(q));
  const classMatch = /^([1-5])xx$/.exec(q);
  if (classMatch) return HTTP_STATUSES.filter((s) => Math.floor(s.code / 100) === Number(classMatch[1]));
  return HTTP_STATUSES.filter((s) =>
    [s.name, s.summary, s.formerly ?? "", s.unofficial ?? ""].some((text) => text.toLowerCase().includes(q)),
  );
}
