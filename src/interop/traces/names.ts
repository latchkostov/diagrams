// The one door for text from a trace (docs/research/trace-import.md § Privacy). Traces hold customer data, so every
// name, host and path that's drawn or reported comes through here, and it's an allow-list: a piece of text stays only
// when it has the plain shape of a name. Addresses, e-mails, ids, long numbers, keys and tokens become `{id}`, and a path
// keeps its first real part only. Only http.route is trusted to be a template, and its parameters stay only when they
// are an identifier. Every pattern is linear, and texts are cut to MAX_TEXT characters before any of them runs.

const MAX_TEXT = 2_048;
const MAX_NAME = 80;
const ID = "{id}";

/** Four numbers with dots, hyphens or underscores between them: an IP address, also inside "ec2-10-0-1-2". */
const IPV4 = /(^|[^0-9a-z])\d{1,3}(?:[._-]\d{1,3}){3,}(?!\d)/gi;
const IPV4_AFTER_A_WORD = /(\D)\d{1,3}(?:[._-]\d{1,3}){3,}(?!\d)/g;
const IPV6 = /(^|[^0-9a-z])((?:[0-9a-f]{0,4}:){2,7}[0-9a-f]{0,4})(?![0-9a-z])/gi;
const UUID = /[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}/gi;
/** Phone numbers, dates, card and account numbers written in groups. */
const DIGIT_GROUPS = /\+?\d(?:[ ()._:-]{0,2}\d){6,}/g;
/** Keys and tokens that say what they are: Stripe's, OpenAI's, GitHub's, GitLab's, Slack's, Google's, and JWTs. */
const SECRET =
  /(^|[^a-z0-9])(?:eyJ|[spr]k[_-](?:live|test|proj|ant)|gh[pousr]_|github_pat_|glpat-|xox[a-z]-|AIza|ya29\.)[^\s}]*/gi;
const BEARER = /\bbearer\s+\S+/gi;
const SQL = /^(?:select|insert|update|delete|merge|with)\s.*\s(?:from|into|set|as)\s/i;
/** Words of letters and digits: an id when they're long and mixed, or mostly digits. */
const WORD = /[A-Za-z0-9]{4,}/g;

function isId(word: string): boolean {
  const digits = word.replace(/\D/g, "").length;
  // "AbCdEfGh…" changes case or kind every other letter; "PaymentsService" doesn't.
  const changes = word.match(/[a-z](?=[A-Z0-9])|[A-Z](?=[0-9])|\d(?=[A-Za-z])/g)?.length ?? 0;
  if (word.length >= 12 && changes >= 4 && word.length / (changes + 1) < 2.5) return true;
  if (!digits) return word.length >= 32 || (word.length >= 10 && !/[aeiouy]/i.test(word));
  return digits >= 5 || (word.length >= 8 && (/^[0-9a-f]+$/i.test(word) || digits >= 3)) || word.length >= 20;
}

/** `text` with everything that looks like an id, an address or a secret replaced by `{id}`. */
const withoutIds = (text: string): string =>
  text
    .replace(BEARER, ID)
    .replace(SECRET, `$1${ID}`)
    .replace(UUID, ID)
    .replace(IPV4, `$1${ID}`)
    .replace(IPV4_AFTER_A_WORD, `$1${ID}`)
    // "Shop::Orders" is a name: an address has a digit, or more colons.
    .replace(IPV6, (all, before: string, address: string) =>
      /\d/.test(address) || address.split(":").length > 4 ? before + ID : all,
    )
    .replace(DIGIT_GROUPS, ID)
    .replace(WORD, (w) => (isId(w) ? ID : w))
    // The rest of a generated name: "orders-{id}-x2x9k".
    .replace(/(\{id\})-(?=[a-z]*\d)[a-z0-9]{5}$/, "$1")
    .replaceAll(`{${ID}}`, ID)
    .replace(/\{id\}(?:[-_.: ]?\{id\})+/g, ID);

/** Is anything left of it but ids? */
const says = (name: string) => /\p{L}/u.test(name.replaceAll(ID, ""));
/** No longer than a name, and without half a `{id}` at the end. */
const short = (name: string) => name.slice(0, MAX_NAME).replace(/\{[^}]*$/, "");

/** What a name is made of; an e-mail address, a query or a quoted text has other characters. */
const NAME_CHUNK = /^(?:[\p{L}\p{M}\p{N}._:$#+&()-]|\{[A-Za-z_]\w{0,30}\})+$/u;
/** Queues, topics and subscriptions written as an address: the name is its last part. */
const ADDRESSED =
  /^(?:\/?(?:queue|topic)s?\/|(?:queue|topic):\/\/|(?:non-)?persistent:\/\/[^/]+\/[^/]+\/|projects\/[^/]+\/(?:topics|subscriptions)\/)([^/]+)$/;
/** "shop/orders", as a cluster names its services. */
const SPACED = /^[a-z][a-z0-9._-]*\/[a-z][a-z0-9._-]*$/;

/** A topic, database, group or product name to show, or undefined when nothing of it but an id is left. */
export function safeName(raw: string | undefined): string | undefined {
  const text = raw?.slice(0, MAX_TEXT).trim();
  if (!text) return undefined;
  const last = ADDRESSED.exec(text)?.[1];
  if (last) return safeName(last);
  if (text.includes("://")) return safeHost(text);
  if (SQL.test(text)) return undefined;
  const name = text.includes("/")
    ? cutPath(text)
    : withoutIds(
        text
          .replace(BEARER, ID)
          .split(/\s+/)
          .map((chunk) => (NAME_CHUNK.test(chunk) ? chunk : ID))
          .join(" "),
      );
  return says(name) ? short(name).trim() : undefined;
}

/** The same for a service, which may be named with its namespace: "shop/orders". */
export const safeService = (raw: string | undefined): string | undefined => {
  const text = raw?.slice(0, MAX_TEXT).trim();
  if (!text || !SPACED.test(text)) return safeName(text);
  const name = withoutIds(text);
  return says(name) ? short(name) : undefined;
};

/** `https://user:pass@shop.example.com:443/x?y` or `shop.example.com:443` → the host's name. Never an address. */
export function safeHost(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let host = raw.slice(0, MAX_TEXT).trim();
  const scheme = host.indexOf("://");
  if (scheme >= 0) host = host.slice(scheme + 3);
  host = host.split(/[/?#]/, 1)[0];
  // `user@` belongs to a URL. Without one, it's an e-mail address.
  if (scheme >= 0) host = host.slice(host.lastIndexOf("@") + 1);
  // More than one colon is an IPv6 address.
  if (host.split(":").length > 2 || host.startsWith("[")) return undefined;
  host = host.split(":", 1)[0].replace(/\.$/, "");
  if (!/^[a-z0-9_][a-z0-9._-]{0,252}$/i.test(host) || /^[\d.]+$/.test(host) || /^localhost$/i.test(host))
    return undefined;
  if (/(^|\.)(in-addr|ip6)\.arpa$|^ip-\d+-\d+-\d+-\d+/i.test(host)) return undefined;
  // The whole host at once: an address is spread over its parts. "2001-db8--1" is one too.
  const name = withoutIds(host)
    .split(".")
    .map((part) => (/^(?=.*\d)[0-9a-f]{0,4}(?:-[0-9a-f]{0,4}){2,7}$/i.test(part) ? ID : part))
    .join(".")
    .toLowerCase();
  return says(name) ? short(name) : undefined;
}

const PREFIX = /^(?:api|rest|public|internal|v\d{1,2})$/i;
/** `orders`, `shopping-cart` or `ShoppingCart`; "Ada-Lovelace" is written like a person. */
const SEGMENT = /^(?:[a-z][a-z_-]{1,30}|[A-Z]?[a-z]+(?:[A-Z][a-z]+)*)$/;
const plainSegment = (part: string) => part.length <= 40 && SEGMENT.test(part) && withoutIds(part) === part;

/** A path as it was called: `/api/users/jane/orders` → `/api/users/…`. What follows may name a customer. */
function cutPath(path: string): string {
  const parts = path.split(/[?#;]/, 1)[0].split("/").filter(Boolean);
  const kept: string[] = [];
  while (parts.length && PREFIX.test(parts[0])) kept.push(parts.shift()!);
  const first = parts.shift();
  if (first !== undefined) kept.push(plainSegment(first) ? first : ID);
  if (parts.length) kept.push("…");
  return `${path.startsWith("/") ? "/" : ""}${kept.join("/")}`;
}

const IDENTIFIER = "([A-Za-z_]\\w{0,30})";
/** A parameter as frameworks write them, → how it's shown. A rule after its name ("{id:int}") is left out. */
const PARAMETERS: [RegExp, (stars: string, name: string) => string][] = [
  [new RegExp(`^\\{(\\*{0,2})${IDENTIFIER}\\??(?:[:=].*)?\\}$`), (stars, name) => `{${stars}${name}}`],
  [new RegExp(`^<(?:[a-z_]\\w{0,20}:)?()${IDENTIFIER}>$`), (_, name) => `<${name}>`],
  [new RegExp(`^\\[{1,2}(?:\\.{3})?()${IDENTIFIER}\\]{1,2}$`), (_, name) => `[${name}]`],
  [new RegExp(`^:()${IDENTIFIER}(?:\\(.*\\))?[?*+]?$`), (_, name) => `:${name}`],
  [new RegExp(`^(\\*{1,2})${IDENTIFIER}?$`), (stars, name) => `${stars}${name ?? ""}`],
];
function parameter(part: string): string | undefined {
  for (const [shape, show] of PARAMETERS) {
    const found = shape.exec(part);
    if (found) return found[2] && withoutIds(found[2]) !== found[2] ? ID : show(found[1], found[2]);
  }
  return undefined;
}

/** A route template: a parameter stays when it's an identifier, a fixed part when it's plain. */
const cutRoute = (route: string) =>
  short(
    route
      // A question mark may also say that a parameter is optional.
      .split(/\?[^/{}]*=|#/, 1)[0]
      .split("/")
      .map(
        (part) =>
          parameter(part) ??
          part
            // `{id}.json`, `{project}:publish`
            .split(/(\{[^{}]*\}|<[^<>]*>|\[[^[\]]*\])/)
            .map((piece) => {
              if (/^[{<[]/.test(piece)) return parameter(piece) ?? ID;
              if (!piece) return piece;
              return /^[\w.$:~-]+$/.test(piece) && !/[A-Z][a-z]+[-_.][A-Z][a-z]+/.test(piece) ? withoutIds(piece) : ID;
            })
            .join(""),
      )
      .join("/"),
  );

const HTTP = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)(?:\s+(\/\S*))?$/i;
const RPC = /^\/?([A-Za-z_][\w.$]{0,79}\/[A-Za-z_]\w{0,59})$/;

/**
 * The operation a request is for ("GET /products/{sku}", "shop.Stock/Reserve"), when it can be told safely. A span's
 * name is never taken for a template: it's cut like any path. Only an RPC span's name is trusted to be a method:
 * "customers/jane" has the same shape.
 */
export function operationOf(o: {
  method?: string;
  route?: string;
  path?: string;
  name?: string;
  rpc?: boolean;
}): string | undefined {
  const http = HTTP.exec(o.name ?? "");
  const method = (HTTP.test(o.method ?? "") ? o.method!.split(/\s/, 1)[0] : (http?.[1] ?? "")).toUpperCase();
  const path = http?.[2] ?? (o.path?.startsWith("/") ? o.path : undefined);
  const where = o.route !== undefined ? cutRoute(o.route) : path !== undefined ? cutPath(path) : undefined;
  if (where) return [method, where].filter(Boolean).join(" ");
  const rpc = o.rpc && !method && RPC.exec(o.name ?? "")?.[1];
  return rpc ? withoutIds(rpc) : undefined;
}

/** Probes and scrapes: they'd draw a caller on every service and pull every average down. */
export const isHealthCheck = (o: { route?: string; path?: string; name?: string }): boolean =>
  /^\/(?:[\w-]+\/)?(?:health|healthz|healthcheck|health-check|ready|readyz|readiness|live|livez|liveness|ping|metrics)(?:\/(?:live|ready|liveness|readiness))?\/?$/i.test(
    (o.route ?? o.path ?? HTTP.exec(o.name ?? "")?.[2] ?? "").split(/[?#]/, 1)[0],
  ) || /^\/?grpc\.health\.v1\.Health\//.test(o.name ?? "");
