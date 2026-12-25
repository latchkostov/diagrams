// Names from a trace that are safe to show (docs/research/trace-import.md § Privacy). Traces hold customer data, so
// everything drawn or reported passes through here first: ids, addresses and long numbers are cut out of names, IP
// addresses are never shown, and a path that isn't a route template keeps only its first real part. Every pattern is
// linear, and texts are cut to MAX_NAME characters before any of them runs.

const MAX_NAME = 200;
const ID = "{id}";

const IPV4 = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;
const IPV6 = /(?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4}/gi;
const EMAIL = /[^\s@/:]{1,64}(?:@|%40)[^\s@/:]{1,100}/gi;
const UUID = /[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}/gi;
/** Phone numbers, dates and account numbers written in groups. */
const DIGIT_GROUPS = /\+?\d(?:[ ().-]?\d){6,}/g;
/** Words of letters and digits: an id when they're long and mixed, or mostly digits. */
const WORD = /[A-Za-z0-9]{4,}/g;

const isId = (word: string) => {
  const digits = word.replace(/\D/g, "").length;
  if (!digits) return word.length >= 32;
  return digits >= 5 || (word.length >= 8 && (/^[0-9a-f]+$/i.test(word) || digits >= 3)) || word.length >= 20;
};

/** `text` with everything that looks like an id, an address or a person's e-mail replaced by `{id}`. */
export function withoutIds(text: string): string {
  return text
    .slice(0, MAX_NAME)
    .replace(EMAIL, ID)
    .replace(UUID, ID)
    .replace(IPV4, ID)
    .replace(IPV6, ID)
    .replace(DIGIT_GROUPS, ID)
    .replace(WORD, (w) => (isId(w) ? ID : w))
    .replace(/\{id\}(?:[-_.:]?\{id\})+/g, ID);
}

/** A service, topic, database or group name to show, or undefined when nothing of it but an id is left. */
export function safeName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const name = withoutIds(raw.trim().replace(/\s+/g, " ")).slice(0, 80).trim();
  return /[\p{L}]/u.test(name.replaceAll(ID, "")) ? name : undefined;
}

/** `https://user:pass@shop.example.com:443/x?y` or `shop.example.com:443` → the host's name. Never an address. */
export function safeHost(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let host = raw.slice(0, 2_048).trim().toLowerCase();
  const scheme = host.indexOf("://");
  if (scheme >= 0) host = host.slice(scheme + 3);
  host = host.split(/[/?#]/, 1)[0];
  host = host.slice(host.lastIndexOf("@") + 1);
  // More than one colon is an IPv6 address.
  if (host.split(":").length > 2 || host.startsWith("[")) return undefined;
  host = host.split(":", 1)[0].replace(/\.$/, "");
  if (!/^[a-z0-9_][a-z0-9._-]{0,252}$/.test(host) || /^[\d.]+$/.test(host) || host === "localhost") return undefined;
  if (/(^|\.)(in-addr|ip6)\.arpa$|^ip-\d+-\d+-\d+-\d+/.test(host)) return undefined;
  const name = host
    .split(".")
    .map((label) => withoutIds(label))
    .join(".");
  return /[a-z]/.test(name.replaceAll(ID, "")) ? name : undefined;
}

const TEMPLATE = /[{}<>*]|\/:/;
const PREFIX = /^(?:api|rest|public|internal|v\d{1,2})$/i;
const PLAIN = /^[a-z][a-z_-]{1,30}$/i;

/** A route template: its parameters stay, and anything that still looks like an id goes. */
const cutRoute = (route: string) =>
  route
    .split(/[?#]/, 1)[0]
    .split("/")
    .map((part) => (/^(?:[{<:*[].*)$/.test(part) ? part.slice(0, 40) : withoutIds(part)))
    .join("/")
    .slice(0, 80);

/** A path as it was called: `/api/users/jane/orders` → `/api/users/…`. What follows may name a customer. */
function cutPath(path: string): string {
  const parts = path.split(/[?#;]/, 1)[0].split("/").filter(Boolean);
  const kept: string[] = [];
  while (parts.length && PREFIX.test(parts[0])) kept.push(parts.shift()!);
  const first = parts.shift();
  if (first !== undefined) kept.push(PLAIN.test(first) ? first : ID);
  if (parts.length) kept.push("…");
  return `/${kept.join("/")}`;
}

const HTTP = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)(?:\s+(\/\S*))?$/i;
const RPC = /^\/?([\w.$-]{1,80}\/[\w.$-]{1,60})$/;

/**
 * The operation a request is for ("GET /products/{sku}", "shop.Stock/Reserve"), when it can be told safely. Only an RPC
 * span's name is trusted to be a method: "customers/jane" has the same shape.
 */
export function operationOf(o: {
  method?: string;
  route?: string;
  path?: string;
  name?: string;
  rpc?: boolean;
}): string | undefined {
  const http = HTTP.exec(o.name ?? "");
  const method = (HTTP.test(o.method ?? "") ? o.method! : (http?.[1] ?? "")).toUpperCase();
  const path = http?.[2];
  const route = o.route ?? (path && TEMPLATE.test(path) ? path : undefined);
  const raw = route === undefined ? (path ?? (o.path?.startsWith("/") ? o.path : undefined)) : undefined;
  const where = route !== undefined ? cutRoute(route) : raw !== undefined ? cutPath(raw) : undefined;
  if (where) return [method, where].filter(Boolean).join(" ");
  const rpc = o.rpc && !method && RPC.exec(o.name ?? "")?.[1];
  return rpc ? withoutIds(rpc) : undefined;
}

/** Probes and scrapes: they'd draw a caller on every service and pull every average down. */
export const isHealthCheck = (o: { route?: string; path?: string; name?: string }): boolean =>
  /^\/(?:[\w-]+\/)?(?:health|healthz|healthcheck|health-check|ready|readyz|readiness|live|livez|liveness|ping|metrics)(?:\/(?:live|ready|liveness|readiness))?\/?$/i.test(
    (o.route ?? o.path ?? HTTP.exec(o.name ?? "")?.[2] ?? "").split(/[?#]/, 1)[0],
  ) || /^\/?grpc\.health\.v1\.Health\//.test(o.name ?? "");
