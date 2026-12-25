import { validateDiagram } from "../interop/native";
import { hasLibraryEntry, isDeletedDiagram, isLibrarySlug, isLocalOnlySource } from "../lib/diagramIO";
import { withoutCollapsed } from "../model/collapsed";
import type { DiagramFile } from "../model/types";
import { transact } from "./db";
import { CAUSES, LIMITS, olderHalf, plan, type Cause, type VersionRow } from "./plan";

// Keeping, listing and reading versions (docs/research/version-history.md). Compressed outside the transaction; decided
// inside it, so two tabs that offer the same state keep it once.

const FORMAT = 1;
type Body = { id: number; body: ArrayBuffer | string };
/** A version taken out, to put back on Undo. */
export type Taken = { row: VersionRow; body: Body | undefined };

export interface Offer {
  slug: string;
  at: number;
  cause: Cause;
  /** The stored text (a document session or a plain diagram), or the diagram. */
  content: string | DiagramFile;
  /** Nothing but time has passed: leave it out when the last version is recent. */
  soon?: boolean;
  named?: boolean;
  name?: string;
}

/** Your diagrams only, and never a private one's. */
export const mayKeep = (slug: string): boolean =>
  isLibrarySlug(slug) && hasLibraryEntry(slug) && !isLocalOnlySource(slug);
/** A diagram whose versions have to go: deleted, or private now. */
export const mustForget = (slug: string): boolean => isDeletedDiagram(slug) || isLocalOnlySource(slug);

/** The diagram alone: no session around it, not what it opens collapsed, and no review comments. */
export function bare(content: string | DiagramFile): DiagramFile | undefined {
  let d: unknown = content;
  try {
    if (typeof d === "string") d = JSON.parse(d);
  } catch {
    return undefined;
  }
  const session = d as { sessionFormat?: unknown; diagram?: unknown } | null;
  if (session?.sessionFormat) d = session.diagram;
  if (!d || typeof d !== "object" || !Array.isArray((d as DiagramFile).nodes)) return undefined;
  const rest = { ...(d as DiagramFile & { comments?: unknown }) };
  delete rest.private;
  delete rest.comments;
  return withoutCollapsed(rest);
}

const isBlank = (d: DiagramFile) =>
  !(d.nodes.length || d.edges?.length || d.groups?.length || d.annotations?.length || d.simulations?.length);

/** Tells two texts apart (53 bits); never a secret. */
export function hashOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const through = (data: BlobPart, stream: GenericTransformStream) =>
  new Response(new Blob([data]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, Uint8Array>));

async function pack(text: string): Promise<ArrayBuffer | string> {
  return typeof CompressionStream === "undefined" ? text : through(text, new CompressionStream("gzip")).arrayBuffer();
}
const unpack = async (body: ArrayBuffer | string): Promise<string> =>
  typeof body === "string" ? body : through(body, new DecompressionStream("gzip")).text();

/** An entry as stored, checked field by field: anything else is damage and is cleaned up with the next version. */
function validRow(value: unknown): value is VersionRow {
  const r = value as Partial<VersionRow> | null;
  return (
    !!r &&
    typeof r.id === "number" &&
    typeof r.slug === "string" &&
    Number.isFinite(r.at) &&
    Number.isFinite(r.bytes) &&
    typeof r.hash === "string" &&
    typeof r.v === "number"
  );
}

/** `refused`: not one of your diagrams any more (deleted, private), or everything was cleared. */
export type Kept = "kept" | "empty" | "same" | "soon" | "full" | "refused" | "no-room" | "failed";

/** Keeps a version, and thins out the older ones, in one transaction. Never throws. */
export async function keep(offer: Offer, now = Date.now(), limits = LIMITS): Promise<Kept> {
  const d = mayKeep(offer.slug) ? bare(offer.content) : undefined;
  if (!d || isLocalOnlySource(offer.slug, d)) return "refused";
  if (isBlank(d)) return "empty";
  const text = JSON.stringify(d);
  try {
    const body = await pack(text);
    const { content: _content, name, soon, ...given } = offer;
    const candidate = {
      ...given,
      ...(name ? { name, named: true } : {}),
      // What the browser stores beside the text counts too, roughly.
      bytes: (typeof body === "string" ? body.length * 2 : body.byteLength) + 400,
      hash: hashOf(text),
      v: FORMAT,
    };
    const write = (halve: boolean) =>
      transact<Kept>("create", ({ versions, bodies, done }) => {
        done("refused");
        const listing = versions.getAll() as IDBRequest<unknown[]>;
        listing.onsuccess = () => {
          // Again, in line with every other tab: it may have been deleted or made private meanwhile.
          if (!mayKeep(offer.slug)) return;
          const all = listing.result.filter(validRow);
          const drop = (id: number) => {
            versions.delete(id);
            bodies.delete(id);
          };
          const spared = new Set(halve ? olderHalf(all) : []);
          const decided = plan(
            all.filter((r) => !spared.has(r.id)),
            { ...candidate, soon },
            now,
            limits,
          );
          done(decided.keep ? "kept" : decided.why);
          if (!decided.keep) return;
          for (const id of [...spared, ...decided.remove]) drop(id);
          for (const r of listing.result as { id: number }[]) if (!validRow(r)) drop(r.id);
          const added = versions.add(candidate);
          added.onsuccess = () => bodies.put({ id: added.result as number, body } satisfies Body);
        };
      });
    try {
      return (await write(false)) ?? "refused";
    } catch (error) {
      if ((error as Error).name !== "QuotaExceededError") throw error;
      return (await write(true)) ?? "refused";
    }
  } catch (error) {
    return (error as Error)?.name === "QuotaExceededError" ? "no-room" : "failed";
  }
}

const rows = (): Promise<VersionRow[] | undefined> =>
  transact<VersionRow[]>("read", ({ versions, done }) => {
    const all = versions.getAll() as IDBRequest<unknown[]>;
    all.onsuccess = () => done(all.result.filter(validRow));
  });

/** A diagram's versions, newest first. Rejects when the browser won't open them. */
export const listVersions = async (slug: string): Promise<VersionRow[]> =>
  ((await rows()) ?? [])
    .filter((r) => r.slug === slug)
    .map((r) => (CAUSES.includes(r.cause) ? r : { ...r, cause: "work" as const }))
    .sort((a, b) => b.id - a.id);

export const slugsWithVersions = async (): Promise<string[]> => [...new Set(((await rows()) ?? []).map((r) => r.slug))];

/** The diagram as it was then, brought up to today's format like any older file; undefined when it can't be read. */
export async function readVersion(row: VersionRow): Promise<DiagramFile | undefined> {
  if (row.v > FORMAT) return undefined;
  try {
    const found = await transact<Body>("read", ({ bodies, done }) => {
      const one = bodies.get(row.id) as IDBRequest<Body>;
      one.onsuccess = () => done(one.result);
    });
    if (!found) return undefined;
    const read = validateDiagram(JSON.parse(await unpack(found.body)));
    return read.ok ? read.diagram : undefined;
  } catch {
    return undefined;
  }
}

/** Names a version (or, with an empty name, takes the name away; it is thinned out like the others then). */
export const nameVersion = (id: number, name: string): Promise<Kept | undefined> =>
  transact<Kept>("change", ({ versions, done }) => {
    const all = versions.getAll() as IDBRequest<unknown[]>;
    all.onsuccess = () => {
      const valid = all.result.filter(validRow);
      const row = valid.find((r) => r.id === id);
      if (!row) return done("refused");
      const taken = valid.reduce((n, r) => n + (r.named && r.id !== id ? r.bytes : 0), row.bytes);
      if (name && taken > LIMITS.namedBytes) return done("full");
      const { name: _name, named: _named, ...rest } = row;
      versions.put({ ...rest, ...(name ? { name } : {}), ...(name || row.cause === "saved" ? { named: true } : {}) });
      done("kept");
    };
  });

/** Takes versions out and hands them over, for Undo. */
export async function takeVersions(which: (row: VersionRow) => boolean): Promise<Taken[]> {
  const taken: Taken[] = [];
  await transact("change", ({ versions, bodies }) => {
    const all = versions.getAll() as IDBRequest<unknown[]>;
    all.onsuccess = () => {
      for (const row of all.result.filter(validRow).filter(which)) {
        const one = bodies.get(row.id) as IDBRequest<Body | undefined>;
        one.onsuccess = () => {
          taken.push({ row, body: one.result });
          versions.delete(row.id);
          bodies.delete(row.id);
        };
      }
    };
  });
  return taken;
}

/** Puts them back exactly as they were, in their old order. */
export const putVersionsBack = (taken: readonly Taken[]): Promise<unknown> =>
  transact("create", ({ versions, bodies }) => {
    for (const { row, body } of taken) {
      if (!mayKeep(row.slug)) continue;
      versions.put(row);
      if (body) bodies.put(body);
    }
  });
