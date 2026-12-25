import { looksLikeCredential } from "../model/relations";
import { HTTP_METHODS, type RequestRoute } from "../model/requestRouting";

// One request of the diagram, checked before any of it reaches the script. The diagram can be somebody else's: what isn't
// an ordinary request is refused and named under "Not in the script", never repaired into something nobody wrote.

/** The longest path or value; the model's own limits are lower or the same. */
const MAX_TEXT = 2000;
const MAX_FIELDS = 64;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/;
// eslint-disable-next-line no-control-regex -- what no part of a request may have
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** The client makes these itself, or they would change where the request goes or how it is framed. */
const OWN_HEADER =
  /^(?:host|content-length|transfer-encoding|connection|proxy-connection|keep-alive|upgrade|te|trailer|expect)$/i;
/** In doubt a secret: that costs a variable. "dbpass" is one, "bypass" isn't. */
const SECRET_NAME =
  /auth(?!ors?(?![a-z]))|cookie|token|secret|passw|pwd|session|credential|signature|bearer|hmac|(?:api|access|private|subscription)[-_]?key|^x-.*-key$|^(?:key|sig|jwt|pin|otp)$|(?<!by|com|sur|tres|over|under)pass(?![a-z])/i;

/** A header or query value as the diagram has it. A secret's value never leaves this module. */
export type RawField = { name: string } & ({ value: string } | { secret: true });
export interface Address {
  method: string;
  path: string;
  query: RawField[];
  headers: RawField[];
  /** A parameter in the path or its query became 1. */
  filled: boolean;
  /** The host the diagram names, without a user or password. */
  host?: string;
}
export interface Checked {
  /** Absent when the method or the path isn't one: then the whole request is left out. */
  address?: Address;
  /** What was left out of it, by name; "" for a name that can't be shown. */
  odd: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Half of a surrogate pair can't be sent, and the script would throw on it. */
const wellFormed = (text: string) => {
  try {
    encodeURIComponent(text);
    return true;
  } catch {
    return false;
  }
};
const secretValue = (value: string) => looksLikeCredential(value) || /^\s*(?:basic|bearer|digest)\s/i.test(value);

function fields(entries: [string, unknown][], headers: boolean, odd: string[]): RawField[] {
  const seen = new Set<string>();
  const out: RawField[] = [];
  for (const [name, value] of entries) {
    const key = headers ? name.toLowerCase() : name;
    const good =
      out.length < MAX_FIELDS &&
      // A query can have a name more than once.
      !(headers && seen.has(key)) &&
      typeof value === "string" &&
      value.length <= MAX_TEXT &&
      !CONTROL.test(value) &&
      wellFormed(value) &&
      !looksLikeCredential(name) &&
      (headers
        ? HEADER_NAME.test(name) && !OWN_HEADER.test(name) && name !== "__proto__"
        : name !== "" && name.length <= 100 && !CONTROL.test(name) && wellFormed(name));
    if (!good) {
      odd.push(looksLikeCredential(name) ? "" : name.slice(0, 60));
      continue;
    }
    seen.add(key);
    out.push(SECRET_NAME.test(name) || secretValue(value) ? { name, secret: true } : { name, value });
  }
  return out;
}

const entriesOf = (value: unknown, name: string, odd: string[]): [string, unknown][] => {
  if (isObject(value)) return Object.entries(value);
  if (value !== undefined) odd.push(name);
  return [];
};

/** `text` with every %xx that stands for an ASCII character undone, however often it was encoded. */
function unescaped(text: string): string {
  for (let i = 0; i < 8; i++) {
    const next = text.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    if (next === text) return text;
    text = next;
  }
  // Nobody encodes a path this often for a good reason.
  return "/..";
}

/** Encoded as a browser would, with what was encoded already left alone. */
const encoded = (path: string) => encodeURI(path).replace(/%25([0-9a-f]{2})/gi, "%$1");

/** A path to ask for, or undefined: never one that leads to another host, out of the base address, or shows a secret. */
function pathOf(raw: unknown, odd: string[]): Pick<Address, "path" | "query" | "filled"> | undefined {
  if (typeof raw !== "string" || !raw || raw.length > MAX_TEXT || !wellFormed(raw)) return undefined;
  let filled = false;
  const real = raw.replace(/\{[^{}/]*\}|(?<=\/):[A-Za-z_]\w*/g, () => {
    filled = true;
    return "1";
  });
  const at = real.indexOf("?");
  const path = at < 0 ? real : real.slice(0, at);
  const plain = unescaped(path);
  if (
    !path.startsWith("/") ||
    /^[/\\]{2}/.test(plain) ||
    /[#\\]/.test(path) ||
    CONTROL.test(plain) ||
    plain.split(/[/\\]/).some((part) => /^\s*\.{1,2}\s*(?:;|$)/.test(part))
  )
    return undefined;
  // A secret inside the path has no name to give a variable, and leaving it out would ask for something else.
  if (
    /:\/\/|:[^/@]*@/.test(plain) ||
    plain.split("/").some((part) => looksLikeCredential(part)) ||
    plain.split(/[/;,&]/).some((part) => /^[^=]+=./.test(part) && SECRET_NAME.test(part.slice(0, part.indexOf("="))))
  )
    return undefined;
  const query: [string, unknown][] = [];
  for (const part of at < 0 ? [] : real.slice(at + 1).split("&")) {
    if (!part) continue;
    // A fragment is never sent, and a second "?" isn't a separator.
    const cut = part.indexOf("=");
    const [name, value] = (cut < 0 ? [part, ""] : [part.slice(0, cut), part.slice(cut + 1)]).map((s) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, " "));
      } catch {
        return undefined;
      }
    });
    if (part.includes("#") || name === undefined || value === undefined) return undefined;
    query.push([name, value]);
  }
  return { path: encoded(path), query: fields(query, false, odd), filled };
}

/** Only for a note: a name or an address with a port, without the user and password some write before it. */
function hostOf(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const host = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^.*@/, "");
  return /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}.-]{0,198})|\[[0-9a-f:.]{2,45}\])(?::\d{1,5})?$/iu.test(host) &&
    !looksLikeCredential(host)
    ? host
    : undefined;
}

export function checkRequest(raw: {
  method?: unknown;
  path?: unknown;
  host?: unknown;
  headers?: unknown;
  query?: unknown;
}): Checked {
  const odd: string[] = [];
  const method = HTTP_METHODS.find((m) => m === raw.method);
  const at = method && pathOf(raw.path, odd);
  if (!at) return { odd: [] };
  const query = [...at.query, ...fields(entriesOf(raw.query, "query", odd), false, odd)];
  const headers = fields(entriesOf(raw.headers, "headers", odd), true, odd);
  const host = hostOf(raw.host);
  if (raw.host !== undefined && !host) odd.push("host");
  return { address: { ...at, method, query, headers, ...(host ? { host } : {}) }, odd };
}

/**
 * The diagram's routes in a shape the simulation's own matching takes, whatever the file says: what isn't text is left
 * out here, and checkRequest says so for the ones that are used.
 */
export function readableRoutes(routes: unknown): RequestRoute[] {
  const texts = (value: unknown) =>
    isObject(value)
      ? Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"))
      : undefined;
  return (Array.isArray(routes) ? routes : []).flatMap((route: unknown): RequestRoute[] => {
    if (!isObject(route) || typeof route.id !== "string") return [];
    const a = isObject(route.address) ? route.address : {};
    return [
      {
        id: route.id,
        address: {
          method: HTTP_METHODS.find((m) => m === a.method) ?? "GET",
          path: typeof a.path === "string" ? a.path : "/",
          ...(typeof a.host === "string" ? { host: a.host } : {}),
          headers: texts(a.headers),
          query: texts(a.query),
        },
      },
    ];
  });
}

/** Hands out the names of environment variables: each to one owner only, whatever the names are made from. */
export function variables(): (wanted: string) => string {
  const taken = new Set<string>();
  return (wanted) => {
    let name = wanted;
    for (let n = 2; taken.has(name); n++) name = `${wanted}_${n}`;
    taken.add(name);
    return name;
  };
}
