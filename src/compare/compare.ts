import { getLocale, t } from "../i18n";
import { formatList } from "../i18n/format";
import { kindLabel, relationLabel } from "../i18n/chrome";
import { stencilLabel } from "../i18n/stencils";
import { annotationTitle } from "../canvas/annotations";
import { FIELDS, diagramDiff, sameStructure as same, structuralText } from "../model/diagramDiff";
import { foregroundLayerOrder } from "../model/layers";
import { relationOf } from "../model/relations";
import { routeName } from "../model/routingAppearance";
import type {
  DiagramAnnotation,
  DiagramEdge,
  DiagramFile,
  DiagramGroup,
  DiagramNode,
  Simulation,
} from "../model/types";
import { isolate } from "../live/bidi";
import { getStencil } from "../stencils/registry";
import { comparable, matchVersions, ownId } from "./match";
import { own } from "./own";
import {
  ANNOTATION_FIELDS,
  DIAGRAM_SETTINGS,
  EDGE_FIELDS,
  EDGE_SETTINGS,
  GROUP_FIELDS,
  NODE_FIELDS,
  NODE_SETTINGS,
  apart,
  plain,
  type At,
  type Names,
  type Words,
} from "./settingWords";
import { SIMULATION_FIELDS } from "./simulationWords";
import {
  ANNOTATION_STANDARDS,
  DIAGRAM_STANDARDS,
  EDGE_STANDARDS,
  GROUP_STANDARDS,
  SIMULATION_STANDARDS,
  edgeStandards,
  nodeStandards,
  type Standards,
} from "./standards";
import { fromTo } from "./fromTo";

// The comparison a person reads: `diagramDiff` says what was added, removed, updated or moved, and this turns each
// into a named entry with one line per setting that differs.

export type Kind = "diagram" | (typeof FIELDS)[number];
/** `unseen` is for a newer trace file only (src/tracesUpdate): the diagram has it, and the file doesn't mention it. */
export type Status = "added" | "removed" | "changed" | "moved" | "unseen";

export interface Line {
  /** "Max deliveries", under any headings it has: "Circuit breaker › Window". */
  setting: string;
  /** How it read before and after. Missing on a side that doesn't have the setting. */
  before?: string;
  after?: string;
  /** A list item that came or went: the setting is its name, and there's no value. */
  item?: "added" | "removed";
  /** Inside something that came or went: only one side has a value, and it isn't "not set" on the other. */
  part?: true;
  /** Where it's drawn, not what it is. */
  layout?: true;
  /** `after` is all there is to say, whichever version is the older: "moved". */
  once?: true;
}

export interface Entry {
  /** Unique across the comparison: "nodes:orders". */
  key: string;
  kind: Kind;
  id: string;
  status: Status;
  name: string;
  /** "Kafka Topic", "Request", "Boundary": what kind of thing it is. */
  type?: string;
  /** The two versions gave it different ids, so it was paired by its name or connections. */
  guessed?: true;
  lines: Line[];
  /** What else to say about it: what a measurement rests on. */
  notes?: string[];
}

export interface Comparison {
  before: DiagramFile;
  after: DiagramFile;
  entries: Entry[];
  guessed: number;
  /** How far most of the diagram moved together: ghosts move along, and it isn't told of each thing. */
  shift: { x: number; y: number };
}

/** In list order: the diagram's own settings first, then what's drawn, then simulations. */
export const KINDS: readonly Kind[] = ["diagram", ...FIELDS];

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
/** Names of what a diagram's ids stand for; an id nothing has is shown as it is. */
function namesOf(d: DiagramFile): Names {
  const nodes = new Map<string, string>([
    ...(d.annotations ?? []).map((a): [string, string] => [a.id, annotationTitle(a)]),
    ...d.nodes.map((n): [string, string] => [n.id, n.label || stencilLabel(getStencil(n.stencil))]),
  ]);
  const groups = new Map((d.groups ?? []).map((g) => [g.id, g.label || t("compare.unnamed")]));
  const edges = new Map(d.edges.map((e) => [e.id, e]));
  const routes = new Map((d.planning?.requestRoutes ?? []).map((r) => [r.id, routeName(r)]));
  // As `scalerGroupRemap` has it, so the same groups are remapped and looked up.
  const unnamed = new Set(
    d.edges.flatMap((e) =>
      e.props?.groupOrigin === "inferred" || e.props?.group === undefined ? [e.props?.group ?? e.id] : [],
    ),
  );
  let endpoints: Map<string, string> | undefined;
  const node = (id: string) => nodes.get(id) ?? ownId(id);
  const names: Names = {
    diagram: d,
    node,
    any: (id) => nodes.get(id) ?? (edges.has(id) ? names.edge(id) : (groups.get(id) ?? ownId(id))),
    consumers: (group) => (unnamed.has(group) ? names.any(group) : group),
    group: (id) => groups.get(id) ?? ownId(id),
    route: (id) => routes.get(id) ?? id,
    edge(id) {
      const e = edges.get(id);
      return e ? fromTo(isolate(node(e.from)), isolate(node(e.to))) : ownId(id);
    },
    endpoint(id) {
      endpoints ??= new Map(
        d.nodes.flatMap((n) =>
          Array.isArray(n.props?.endpoints)
            ? (n.props.endpoints as { id: string; method: string; path: string }[]).map((e): [string, string] => [
                e.id,
                `${e.method} ${e.path}`,
              ])
            : [],
        ),
      );
      return endpoints.get(id) ?? id;
    },
  };
  return names;
}

// ---------------------------------------------------------------- one thing's settings

interface Table {
  words: Record<string, Words>;
  /** Paths with words somewhere below them. */
  above: ReadonlySet<string>;
  wild: ReadonlySet<string>;
  /** Where each path comes in the order the words are written, which is the inspector's, more or less. */
  place: ReadonlyMap<string, number>;
}
const tables = new WeakMap<Record<string, Words>, Table>();
function table(words: Record<string, Words>): Table {
  let made = tables.get(words);
  if (!made) {
    const above = new Set<string>();
    const wild = new Set<string>();
    const place = new Map<string, number>();
    for (const [i, path] of Object.keys(words).entries()) {
      if (!place.has(path)) place.set(path, i);
      const parts = path.replaceAll("[]", ".[]").split(".");
      for (let n = 1; n < parts.length; n++) {
        const parent = parts.slice(0, n).join(".").replaceAll(".[]", "[]");
        above.add(parent);
        if (!place.has(parent)) place.set(parent, i);
        if (parts[n] === "*") wild.add(parent);
      }
    }
    tables.set(words, (made = { words, above, wild, place }));
  }
  return made;
}

interface Side {
  value: unknown;
  parent: Json;
  root: Json;
  names: Names;
}

/** Walks two versions of one object and writes a line per setting that differs. */
class Settings {
  readonly lines: Line[] = [];
  private readonly table: Table;
  /** Settings not to repeat: a name gives them already. */
  private said: ReadonlySet<string> = new Set();
  /** Inside something only one version has: every setting of it is told, usual or not. */
  private alone = false;
  constructor(
    words: Record<string, Words>,
    private readonly names: { before: Names; after: Names },
    /** What a setting nobody gave words to is listed under. */
    private readonly other: () => string,
    /** What a setting is, by its path, when a file leaves it out (undefined: nothing in particular). */
    private readonly standard: (path: string, at: At) => unknown,
  ) {
    this.table = table(words);
  }

  compare(before: unknown, after: unknown, said: readonly string[] = []) {
    this.alone = before === undefined || after === undefined;
    this.said = new Set(said);
    const side = (value: unknown, names: Names): Side => ({
      value,
      parent: {},
      root: isObject(value) ? value : {},
      names,
    });
    this.inside("", [], [], side(before, this.names.before), side(after, this.names.after));
    return this.lines;
  }

  private at(side: Side, keys: readonly string[]) {
    return { names: side.names, keys, parent: side.parent, root: side.root };
  }

  private setting(headings: readonly string[], label?: string) {
    const all = [...headings, ...(label === undefined ? [] : [label])];
    // "Scaling › Scaling" says it twice.
    const parts = all.filter((part, i) => part !== all[i - 1]);
    return parts.length > 1 ? parts.map(isolate).join(" › ") : (parts[0] ?? "");
  }

  private value(path: string, keys: readonly string[], headings: readonly string[], before: Side, after: Side): void {
    if (this.said.has(path) || same(before.value, after.value)) return;
    if (!this.alone && (before.value === undefined || after.value === undefined)) {
      const [without, value] = before.value === undefined ? [before, after.value] : [after, before.value];
      const usual = this.standard(path, this.at(without, keys));
      if (usual !== undefined && same(usual, value)) return;
    }
    const words = own(this.table.words, path);
    const shown = after.value === undefined ? before : after;
    if (words?.value || (words?.switch && !isObject(shown.value))) {
      const read = (side: Side) =>
        side.value === undefined
          ? undefined
          : words.value
            ? words.value(side.value, this.at(side, keys))
            : t("resilience.off");
      let was = read(before);
      let is = read(after);
      // Two values that round to the same words still differ: show them as the file has them. Of a line that bends
      // elsewhere, that it moved is all there is to say.
      const once = words.layout && was !== undefined && was === is;
      if (once) [was, is] = [undefined, t("compare.moved")];
      else if (was !== undefined && was === is) [was, is] = apart(before.value, after.value);
      this.lines.push({
        setting: this.setting(headings, words.label(this.at(shown, keys))),
        before: was,
        after: is,
        ...(words.layout ? { layout: true } : {}),
        ...(once ? { once } : {}),
      });
      return;
    }
    if (!words && !this.table.above.has(path)) {
      this.lines.push({
        setting: this.setting([this.other(), ...headings], keys.at(-1)),
        before: before.value === undefined ? undefined : plain(before.value),
        after: after.value === undefined ? undefined : plain(after.value),
      });
      return;
    }
    const inner = words ? [...headings, words.label(this.at(shown, keys))] : headings;
    if (words?.switch && isObject(before.value) !== isObject(after.value))
      this.lines.push({
        setting: this.setting(inner),
        before: isObject(before.value) ? t("resilience.on") : t("resilience.off"),
        after: isObject(after.value) ? t("resilience.on") : t("resilience.off"),
      });
    const whole = !!words?.switch && isObject(before.value) !== isObject(after.value);
    if (whole) return this.parts(() => this.inside(path, keys, inner, before, after));
    if (Array.isArray(before.value) || Array.isArray(after.value))
      this.items(path, keys, headings, words, before, after);
    else if (isObject(before.value) || isObject(after.value)) this.inside(path, keys, inner, before, after);
    // Neither side has the shape the words are for (a hand-edited file).
    else
      this.lines.push({
        setting: this.setting([this.other(), ...inner]),
        before: before.value === undefined ? undefined : plain(before.value),
        after: after.value === undefined ? undefined : plain(after.value),
      });
  }

  /** Marks the lines `write` adds as the contents of something that came or went, whose name gives `said`. */
  private parts(write: () => void, said: readonly string[] = []) {
    const from = this.lines.length;
    const was = { said: this.said, alone: this.alone };
    this.said = new Set([...was.said, ...said]);
    this.alone = true;
    write();
    this.said = was.said;
    this.alone = was.alone;
    for (let i = from; i < this.lines.length; i++) this.lines[i].part = true;
  }

  private inside(path: string, keys: readonly string[], headings: readonly string[], before: Side, after: Side) {
    const old: Json = isObject(before.value) ? before.value : {};
    const next: Json = isObject(after.value) ? after.value : {};
    // Settings without words by name, whichever version has them.
    const seen = new Set([...Object.keys(old), ...Object.keys(next)].sort());
    const at = (key: string) => this.table.place.get(path ? `${path}.${key}` : key) ?? Infinity;
    const known = [...seen].map((key) => [key, at(key)] as const).sort((a, b) => (a[1] < b[1] ? -1 : +(a[1] > b[1])));
    const identity = path.endsWith("[]") ? own(this.table.words, path.slice(0, -2))?.id : undefined;
    for (const [key] of known) {
      if (key === identity) continue;
      const full = path ? `${path}.${key}` : key;
      const named = Object.hasOwn(this.table.words, full) || this.table.above.has(full);
      this.value(
        named || !this.table.wild.has(path) ? full : `${path}.*`,
        [...keys, key],
        headings,
        { ...before, value: own(old, key), parent: old },
        { ...after, value: own(next, key), parent: next },
      );
    }
  }

  private items(
    path: string,
    keys: readonly string[],
    headings: readonly string[],
    words: Words | undefined,
    before: Side,
    after: Side,
  ) {
    const old = (Array.isArray(before.value) ? before.value : []) as unknown[];
    const next = (Array.isArray(after.value) ? after.value : []) as unknown[];
    const name = (side: Side, item: unknown, i: number) =>
      words?.item && isObject(item) ? words.item(item, i + 1, this.at(side, keys)) : plain(item);
    const pairs = align(old, next, words?.id);
    for (const [i, j] of pairs) {
      const parent = (side: Side, value: unknown): Side => ({ ...side, value });
      if (i === undefined || j === undefined) {
        const inner = [...headings, i === undefined ? name(after, next[j!], j!) : name(before, old[i], i)];
        this.lines.push({ setting: this.setting(inner), item: i === undefined ? "added" : "removed" });
        const at = [...keys, String(i ?? j)];
        const item = i === undefined ? next[j!] : old[i];
        this.parts(
          () =>
            this.inside(
              `${path}[]`,
              at,
              inner,
              parent(before, i === undefined ? undefined : old[i]),
              parent(after, j === undefined ? undefined : next[j]),
            ),
          // "Expectation “No order is lost”: added" needs no "Name: No order is lost" below it.
          words?.says && isObject(item) ? words.says(item).map((key) => `${path}[].${key}`) : [],
        );
        continue;
      }
      if (same(old[i], next[j])) continue;
      const from = this.lines.length;
      this.inside(
        `${path}[]`,
        [...keys, String(j)],
        [...headings, name(before, old[i], i)],
        parent(before, old[i]),
        parent(after, next[j]),
      );
      // A list of plain values, or an item in a shape the words aren't for.
      if (this.lines.length === from && !(isObject(old[i]) && isObject(next[j]))) {
        const [was, is] = apart(old[i], next[j]);
        this.lines.push({ setting: this.setting(headings, name(after, next[j], j)), before: was, after: is });
      }
    }
    const called = words?.ordered;
    if (called) {
      const kept = pairs.filter(([i, j]) => i !== undefined && j !== undefined) as [number, number][];
      const now = [...kept].sort((a, b) => a[1] - b[1]);
      const was = [...kept].sort((a, b) => a[0] - b[0]);
      if (now.some((pair, i) => pair !== was[i])) {
        const inOrder = (list: [number, number][], items: readonly unknown[], at: 0 | 1) =>
          formatList(list.map((pair) => isolate(called(items[pair[at]] as Json))));
        this.lines.push({
          setting: this.setting([...headings, words.label(this.at(after, keys))], t("routing.order")),
          before: inOrder(was, old, 0),
          after: inOrder(now, next, 1),
        });
      }
    }
  }
}

/** Comparing every pair of two long lists isn't worth the wait: this many comparisons at most. */
const MAX_SCORES = 90_000;

/**
 * Pairs the items of two lists: by id, or by content where they have none (equal ones first, then the most alike).
 * Which list is the older makes no difference. In long lists only items about as far down are compared.
 */
export function align(
  old: readonly unknown[],
  next: readonly unknown[],
  id?: string,
): [number | undefined, number | undefined][] {
  const to = new Map<number, number>();
  const taken = new Set<number>();
  const pair = (i: number, j: number) => {
    to.set(i, j);
    taken.add(j);
  };
  const named = (v: unknown) => !!id && isObject(v) && typeof own(v, id) === "string";
  const key = (v: unknown) => (named(v) ? `#${String((v as Json)[id!])}` : structuralText(v));
  // What stayed where it was, counted from the top and then from the end, needs no looking for.
  const all = Math.min(old.length, next.length);
  for (let i = 0; i < all; i++) if (same(old[i], next[i])) pair(i, i);
  for (let back = 1; old.length !== next.length && back <= all; back++) {
    const [i, j] = [old.length - back, next.length - back];
    if (!to.has(i) && !taken.has(j) && same(old[i], next[j])) pair(i, j);
  }
  const places = new Map<string, number[]>();
  for (let j = next.length - 1; j >= 0; j--) {
    if (taken.has(j)) continue;
    const k = key(next[j]);
    const list = places.get(k);
    if (list) list.push(j);
    else places.set(k, [j]);
  }
  old.forEach((v, i) => {
    if (to.has(i)) return;
    const j = places.get(key(v))?.pop();
    if (j !== undefined) pair(i, j);
  });

  // Items with ids that didn't match are different items; without ids, half alike is the same one, edited.
  const parts = (v: unknown, at = ""): string[] =>
    isObject(v)
      ? Object.entries(v).flatMap(([k, x]) => parts(x, `${at}.${k}`))
      : [`${at}=${Array.isArray(v) ? structuralText(v) : JSON.stringify(v)}`];
  const rest = (items: readonly unknown[], done: { has(i: number): boolean }) =>
    items.flatMap((v, i) => (done.has(i) || named(v) ? [] : [{ i, parts: new Set(parts(v)) }]));
  const left = rest(old, to);
  const right = rest(next, taken);
  // By the shorter list, whichever that is: at most this many for each of its items.
  const reach = Math.max(1, Math.floor(MAX_SCORES / Math.max(1, Math.min(left.length, right.length)) / 2));
  const found: { i: number; j: number; score: number; apart: number; sum: number }[] = [];
  left.forEach((a, at) => {
    const end = Math.min(right.length, at + reach + 1);
    for (let k = Math.max(0, at - reach); k < end; k++) {
      const b = right[k];
      let alike = 0;
      for (const part of a.parts) if (b.parts.has(part)) alike++;
      const score = alike / Math.max(a.parts.size, b.parts.size);
      if (score >= 0.5) found.push({ i: a.i, j: b.i, score, apart: Math.abs(at - k), sum: at + k });
    }
  });
  // The best pairs first, near ones before far ones, so it's the same pairs whichever list is the older.
  found.sort((a, b) => b.score - a.score || a.apart - b.apart || a.sum - b.sum);
  for (const { i, j } of found) if (!to.has(i) && !taken.has(j)) pair(i, j);
  return [
    ...old.map((_, i): [number, number | undefined] => [i, to.get(i)]),
    ...next.flatMap((_, j): [undefined, number][] => (taken.has(j) ? [] : [[undefined, j]])),
  ];
}

// ---------------------------------------------------------------- the whole comparison

/** Relation and message kind are one choice to a person ("Request", "Config"), so they're compared as one. */
const relationship = (e: DiagramEdge) => {
  const relation = relationOf(e);
  return relation === "flow" ? (e.kind ?? "async") : relation;
};
const edgeFields = (e: DiagramEdge) => {
  const { id: _id, kind: _kind, props: _props, ...rest } = e;
  return { ...rest, relation: relationship(e) };
};
const fields = (item: { id: string }) => {
  const { id: _id, props: _props, ...rest } = item as { id: string; props?: unknown };
  return rest;
};

function typeOf(kind: Kind, item: unknown): string | undefined {
  switch (kind) {
    case "nodes":
      return stencilLabel(getStencil((item as DiagramNode).stencil));
    case "edges": {
      const r = relationship(item as DiagramEdge);
      return r === "sync" ? t("chrome.request") : r === "async" ? t("chrome.message") : relationLabel[r];
    }
    case "annotations":
      return kindLabel[(item as DiagramAnnotation).kind];
    // Their headings in the list say it.
    case "groups":
    case "simulations":
    case "diagram":
      return undefined;
  }
}

function nameOf(kind: Kind, item: { id: string }, names: Names): string {
  switch (kind) {
    case "nodes":
      return names.node(item.id);
    case "edges":
      return names.edge(item.id);
    case "groups":
      return (item as DiagramGroup).label || t("compare.unnamed");
    case "annotations":
      return annotationTitle(item as DiagramAnnotation).replace(/\s*\n\s*/g, " ");
    default:
      return (item as Simulation).title || item.id;
  }
}

/** What an added or removed thing's own name and kind already say, by the paths of its settings. */
function givenAway(kind: Kind, item: unknown): readonly string[] {
  switch (kind) {
    case "nodes":
      return ["label", "stencil"];
    case "edges":
      return ["from", "to", "relation", "relationOrigin", "groupOrigin"];
    case "groups":
      return ["label"];
    case "annotations": {
      const a = item as DiagramAnnotation;
      // It's called by its first line: the others are still to be told.
      return annotationTitle(a) === a.text.trim() ? ["kind", "text"] : ["kind"];
    }
    case "simulations":
      return ["title"];
    case "diagram":
      return [];
  }
}

function linesOf(kind: Kind, before: unknown, after: unknown, names: { before: Names; after: Names }): Line[] {
  const said = before === undefined || after === undefined ? givenAway(kind, after ?? before) : [];
  const read = <T>(
    words: Record<string, Words>,
    of: (v: T) => unknown,
    standard: Standards | ((path: string, at: At) => unknown),
    under = () => t("compare.otherData"),
  ) =>
    new Settings(
      words,
      names,
      under,
      typeof standard === "function" ? standard : (path, at) => own(standard, path)?.(at),
    ).compare(
      before === undefined ? undefined : of(before as T),
      after === undefined ? undefined : of(after as T),
      said,
    );
  const custom = () => t("inspector.customProperties");
  /** The version of this thing that a setting was looked up in. */
  const owner = <T>({ names: side }: At) => (side === names.before ? before : after) as T | undefined;
  switch (kind) {
    case "nodes":
      return [
        ...read<DiagramNode>(NODE_FIELDS, fields, {}),
        ...read<DiagramNode>(NODE_SETTINGS, (n) => n.props ?? {}, nodeStandards(owner), custom),
      ];
    case "edges":
      return [
        ...read<DiagramEdge>(EDGE_FIELDS, edgeFields, EDGE_STANDARDS),
        ...read<DiagramEdge>(EDGE_SETTINGS, (e) => e.props ?? {}, edgeStandards(owner), custom),
      ];
    case "groups":
      return read<DiagramGroup>(GROUP_FIELDS, fields, GROUP_STANDARDS);
    case "annotations":
      return read<DiagramAnnotation>(ANNOTATION_FIELDS, fields, ANNOTATION_STANDARDS);
    case "simulations":
      return read<Simulation>(SIMULATION_FIELDS, fields, SIMULATION_STANDARDS);
    case "diagram":
      return read<Json>(DIAGRAM_SETTINGS, (d) => d, DIAGRAM_STANDARDS);
  }
}

/** x and y are one move to a person, and its numbers mean nothing: "Position: moved". */
function joinMoves(lines: Line[]): Line[] {
  const position = t("compare.position");
  const rest = lines.filter((l) => !(l.layout && l.setting === position));
  return rest.length === lines.length
    ? lines
    : [...rest, { setting: position, after: t("compare.moved"), layout: true, once: true }];
}

/** The distance most of the diagram moved by, or none. */
function commonShift(before: DiagramFile, after: DiagramFile): { x: number; y: number } {
  const old = new Map([...before.nodes, ...(before.groups ?? [])].map((n) => [n.id, n]));
  const counts = new Map<string, number>();
  let total = 0;
  for (const n of [...after.nodes, ...(after.groups ?? [])]) {
    const o = old.get(n.id);
    if (!o) continue;
    total++;
    const key = `${n.x - o.x},${n.y - o.y}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  for (const [key, n] of counts)
    if (total > 1 && n > total / 2) {
      const [x, y] = key.split(",").map(Number);
      return { x, y };
    }
  return { x: 0, y: 0 };
}

/** The diagram moved as one: every position and bend. */
function shifted(d: DiagramFile, by: { x: number; y: number }): DiagramFile {
  if (!by.x && !by.y) return d;
  const move = <T extends { x: number; y: number }>(p: T): T => ({ ...p, x: p.x + by.x, y: p.y + by.y });
  return {
    ...d,
    nodes: d.nodes.map(move),
    edges: d.edges.map((e) => (e.waypoints ? { ...e, waypoints: e.waypoints.map(move) } : e)),
    ...(d.groups ? { groups: d.groups.map(move) } : {}),
    ...(d.annotations ? { annotations: d.annotations.map(move) } : {}),
  };
}

/** Whether what's in both versions is stacked another way: by the order it's drawn in, however a file writes that. */
function restacked(before: DiagramFile, after: DiagramFile): boolean {
  const old = foregroundLayerOrder(before);
  const next = foregroundLayerOrder(after);
  const had = new Set(old);
  const has = new Set(next);
  const kept = next.filter((id) => had.has(id));
  return old.filter((id) => has.has(id)).some((id, i) => id !== kept[i]);
}

const STATUS_ORDER: readonly Status[] = ["added", "removed", "changed", "moved", "unseen"];

/** Compares two versions, older first. `guess` pairs things whose ids differ by name and connections. */
export function compareVersions(older: DiagramFile, newer: DiagramFile, guess = true): Comparison {
  const after = comparable(newer);
  const matched = matchVersions(comparable(older), after, guess);
  const shift = commonShift(matched.before, after);
  const before = shifted(matched.before, shift);
  const diff = diagramDiff(before, after);
  const names = { before: namesOf(before), after: namesOf(after) };
  const collator = new Intl.Collator(getLocale(), { numeric: true });
  const entries: Entry[] = [];

  // What belongs to the diagram itself. Lists of elements have their own entries.
  const settings = (d: DiagramFile) =>
    Object.fromEntries(
      Object.entries(d).filter(
        // The format's number only follows from what the file uses, and the order of layers is told by its effect.
        ([key]) => key !== "format" && key !== "layerOrder" && !(FIELDS as readonly string[]).includes(key),
      ),
    );
  if (diff.hasChanges || shift.x || shift.y) {
    const lines = linesOf("diagram", settings(before), settings(after), names);
    if (shift.x || shift.y)
      lines.push({ setting: t("compare.position"), after: t("compare.movedTogether"), layout: true, once: true });
    if (restacked(before, after))
      lines.push({ setting: t("compare.stacking"), after: t("compare.stackingChanged"), layout: true, once: true });
    if (lines.length)
      entries.push({
        key: "diagram:",
        kind: "diagram",
        id: "",
        status: lines.every((l) => l.layout) ? "moved" : "changed",
        name: t("compare.wholeDiagram"),
        lines,
      });
  }

  for (const kind of FIELDS) {
    const olds = new Map<string, { id: string }>((before[kind] ?? []).map((item) => [item.id, item]));
    const news = new Map<string, { id: string }>((after[kind] ?? []).map((item) => [item.id, item]));
    const found: Entry[] = [];
    const add = (id: string, status: Status) => {
      const o = olds.get(id);
      const n = news.get(id);
      const lines = joinMoves(linesOf(kind, o, n, names));
      const item = (n ?? o)!;
      const kept = o && n;
      // Only in ways nobody can see or set: nothing changed.
      if (kept && !lines.length) return;
      // Where something that came or went is drawn goes without saying.
      const told = kept ? lines : lines.filter((l) => !l.layout);
      found.push({
        key: `${kind}:${id}`,
        kind,
        id,
        // The engine calls any setting an update; where a line bends or how big a note is, is layout here.
        status: kept ? (told.every((l) => l.layout) ? "moved" : "changed") : status,
        name: nameOf(kind, item, n ? names.after : names.before),
        type: typeOf(kind, item),
        ...(matched.guessed.has(`${kind}:${id}`) ? { guessed: true } : {}),
        lines: told,
      });
    };
    for (const id of diff.added[kind]) add(id, "added");
    for (const id of diff.removed[kind]) add(id, "removed");
    for (const id of diff.updated[kind]) add(id, "changed");
    for (const id of diff.moved[kind]) add(id, "moved");
    found.sort(
      (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || collator.compare(a.name, b.name),
    );
    entries.push(...found);
  }
  return { before, after, entries, guessed: matched.guessed.size, shift };
}

/** Without where things are drawn: neither what only moved, nor "Position: moved" of what changed too. */
export const withoutMoves = (entries: readonly Entry[]): Entry[] =>
  entries.flatMap((e) =>
    e.status === "moved" ? [] : [e.lines.some((l) => l.layout) ? { ...e, lines: e.lines.filter((l) => !l.layout) } : e],
  );

export interface Counts {
  added: number;
  removed: number;
  changed: number;
  moved: number;
  unseen?: number;
}
export function countEntries(entries: readonly Entry[]): Counts {
  const counts: Counts = { added: 0, removed: 0, changed: 0, moved: 0 };
  for (const e of entries) counts[e.status] = (counts[e.status] ?? 0) + 1;
  return counts;
}
