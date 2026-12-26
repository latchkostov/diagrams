import { fullName } from "../interop/traces/traced";
import type { SimRole } from "../model/types";

// Whether two names mean the same thing (docs/research/traces-update.md § Matching): "Orders API" is "orders-api", and
// "orders-service-v2" is "Orders".

export type Kind = "service" | "store" | "broker" | "outside" | "source";

/** What a component is, as far as its name can be taken for another's. Undefined: traces never show it. */
export function kindOfRole(role: SimRole | undefined): Kind | undefined {
  switch (role) {
    case "processor":
    case "gateway":
      return "service";
    case "store":
      return "store";
    case "queue":
    case "topic":
    case "stream":
      return "broker";
    case "sink":
      return "outside";
    case "source":
      return "source";
    default:
      return undefined;
  }
}

/** What a person may well draw a traced part as: a browser app as a client, a service of another team as an outside API. */
export function goesWith(traced: Kind | undefined, drawn: Kind | undefined): boolean {
  if (!traced || !drawn) return false;
  if (traced === "store" || traced === "broker" || drawn === "store" || drawn === "broker") return traced === drawn;
  return true;
}

const flat = (s: string) => s.normalize("NFKC").toLowerCase();

/** The name without case, spaces, dashes, dots and underscores. */
export const plainName = (s: string) => flat(s).replace(/[\s\-_.]+/g, "");

/** Its words, "OrderService" apart too. */
export const wordsOf = (s: string): string[] =>
  flat(s.replace(/(\p{Ll}|\d)(\p{Lu})/gu, "$1 $2")).match(/[^\s\-_./]+/g) ?? [];

const ENDINGS: Record<Kind, ReadonlySet<string>> = {
  service: new Set(["service", "services", "svc", "microservice"]),
  source: new Set(["service", "services", "svc"]),
  store: new Set(["database", "db", "cache", "store", "datastore"]),
  broker: new Set(["topic", "queue", "stream"]),
  outside: new Set(["service", "svc", "api"]),
};

/** The name without what says only what kind of thing it is, or which version. Empty when that's all it says. */
export function looseName(s: string, kind: Kind): string {
  const words = wordsOf(s.replace(/[\s\-_]v?\d+(\.\d+)+$/i, ""));
  while (words.length && (ENDINGS[kind].has(words.at(-1)!) || (words.length > 1 && /^v\d+$/.test(words.at(-1)!))))
    words.pop();
  return words.join("");
}

/** "stripe" of "api.stripe.com": what a person calls an outside service. */
export function domainName(host: string): string | undefined {
  const parts = flat(host).split(".");
  if (parts.length < 2 || parts.some((p) => !p) || /\s/.test(host)) return undefined;
  // "shop.co.uk": the part before a short second level.
  const at = parts.length > 2 && parts.at(-2)!.length <= 3 && parts.at(-1)!.length === 2 ? -3 : -2;
  return parts.at(at);
}

const singular = (w: string) => (w.length > 3 ? w.replace(/s$/, "") : w);

/** One name says all the other does, and more: "orders" and "orders-api", "Order" and "orders". Not proof, a hint. */
export function saysMore(a: string, b: string): boolean {
  const [x, y] = [a, b].map(
    (s) =>
      new Set(
        wordsOf(s)
          .map(singular)
          .filter((w) => !NOTHING.has(w)),
      ),
  );
  const [less, more] = x.size <= y.size ? [x, y] : [y, x];
  return less.size > 0 && [...less].every((w) => more.has(w));
}
const NOTHING = new Set(["service", "svc", "api", "app", "the", "db", "database", "cache", "queue", "topic", "server"]);

/** How a component's note may name a traced part: with its namespace, or without. */
export const namesOf = (c: Parameters<typeof fullName>[0]): string[] => [...new Set([fullName(c), c.label])];
