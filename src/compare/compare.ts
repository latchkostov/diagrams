import { getLocale, t } from "../i18n";
import { formatList } from "../i18n/format";
import { kindLabel, relationLabel } from "../i18n/chrome";
import { stencilLabel } from "../i18n/stencils";
import { annotationTitle } from "../canvas/annotations";
import { FIELDS, diagramDiff, structuralText } from "../model/diagramDiff";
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
import { comparable, matchVersions } from "./match";
import {
  ANNOTATION_FIELDS,
  DIAGRAM_SETTINGS,
  EDGE_FIELDS,
  EDGE_SETTINGS,
  GROUP_FIELDS,
  NODE_FIELDS,
  NODE_SETTINGS,
  plain,
  type Names,
  type Words,
} from "./settingWords";
import { SIMULATION_FIELDS } from "./simulationWords";

// The comparison a person reads: `diagramDiff` says what was added, removed, updated or moved, and this turns each
// into a named entry with one line per setting that differs.

export type Kind = "diagram" | (typeof FIELDS)[number];
export type Status = "added" | "removed" | "changed" | "moved";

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
const same = (a: unknown, b: unknown) => a === b || structuralText(a) === structuralText(b);

/** Names of what a diagram's ids stand for; an id nothing has is shown as it is. */
function namesOf(d: DiagramFile): Names {
  const nodes = new Map<string, string>([
    ...(d.annotations ?? []).map((a): [string, string] => [a.id, annotationTitle(a)]),
    ...d.nodes.map((n): [string, string] => [n.id, n.label || stencilLabel(getStencil(n.stencil))]),
  ]);
  const groups = new Map((d.groups ?? []).map((g) => [g.id, g.label || t("compare.unnamed")]));
  const edges = new Map(d.edges.map((e) => [e.id, e]));
  const routes = new Map((d.planning?.requestRoutes ?? []).map((r) => [r.id, routeName(r)]));
  let endpoints: Map<string, string> | undefined;
  const node = (id: string) => nodes.get(id) ?? id;
  const names: Names = {
    diagram: d,
    node,
    any: (id) => nodes.get(id) ?? (edges.has(id) ? names.edge(id) : (groups.get(id) ?? id)),
    group: (id) => groups.get(id) ?? id,
    route: (id) => routes.get(id) ?? id,
    edge(id) {
      const e = edges.get(id);
      return e ? t("compare.edgeName", { from: isolate(node(e.from)), to: isolate(node(e.to)) }) : id;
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
}
const tables = new WeakMap<Record<string, Words>, Table>();
function table(words: Record<string, Words>): Table {
  let made = tables.get(words);
  if (!made) {
    const above = new Set<string>();
    const wild = new Set<string>();
    for (const path of Object.keys(words)) {
      const parts = path.replaceAll("[]", ".[]").split(".");
      for (let i = 1; i < parts.length; i++) {
        const parent = parts.slice(0, i).join(".").replaceAll(".[]", "[]");
        above.add(parent);
        if (parts[i] === "*") wild.add(parent);
      }
    }
    tables.set(words, (made = { words, above, wild }));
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
  constructor(
    words: Record<string, Words>,
    private readonly names: { before: Names; after: Names },
    /** What a setting nobody gave words to is listed under. */
    private readonly other: () => string,
  ) {
    this.table = table(words);
  }

  compare(before: unknown, after: unknown) {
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
    if (same(before.value, after.value)) return;
    const words = this.table.words[path];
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
      // Two values that round to the same words still differ: show them as the file has them.
      if (was !== undefined && was === is && !words.layout) {
        was = plain(before.value);
        is = plain(after.value);
      }
      this.lines.push({
        setting: this.setting(headings, words.label(this.at(shown, keys))),
        before: was,
        after: is,
        ...(words.layout ? { layout: true } : {}),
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

  /** Marks the lines `write` adds as the contents of something that came or went. */
  private parts(write: () => void) {
    const from = this.lines.length;
    write();
    for (let i = from; i < this.lines.length; i++) this.lines[i].part = true;
  }

  private inside(path: string, keys: readonly string[], headings: readonly string[], before: Side, after: Side) {
    const old: Json = isObject(before.value) ? before.value : {};
    const next: Json = isObject(after.value) ? after.value : {};
    const seen = new Set([...Object.keys(old), ...Object.keys(next)]);
    // In the order the words are written: the inspector's, more or less.
    const order = Object.keys(this.table.words);
    const at = (key: string) => {
      const own = path ? `${path}.${key}` : key;
      const i = order.findIndex((p) => p === own || p.startsWith(`${own}.`) || p.startsWith(`${own}[]`));
      return i < 0 ? order.length : i;
    };
    const known = [...seen].map((key) => [key, at(key)] as const).sort((a, b) => a[1] - b[1]);
    const identity = path.endsWith("[]") ? this.table.words[path.slice(0, -2)]?.id : undefined;
    for (const [key] of known) {
      if (key === identity) continue;
      const own = path ? `${path}.${key}` : key;
      const named = Object.hasOwn(this.table.words, own) || this.table.above.has(own);
      const next_ = named || !this.table.wild.has(path) ? own : `${path}.*`;
      this.value(
        next_,
        [...keys, key],
        headings,
        { ...before, value: old[key], parent: old },
        { ...after, value: next[key], parent: next },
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
        const own = [...keys, String(i ?? j)];
        const title = inner.at(-1)!;
        const from = this.lines.length;
        this.parts(() =>
          this.inside(
            `${path}[]`,
            own,
            inner,
            parent(before, i === undefined ? undefined : old[i]),
            parent(after, j === undefined ? undefined : next[j]),
          ),
        );
        // "Expectation “No order is lost”: added" needs no "Name: No order is lost" below it.
        const told = this.lines.splice(from).filter((l) => {
          const only = l.after ?? l.before;
          return !only || only.length < 3 || !title.includes(only);
        });
        this.lines.push(...told);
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
      if (this.lines.length === from)
        this.lines.push({
          setting: this.setting(headings, name(after, next[j], j)),
          before: plain(old[i]),
          after: plain(next[j]),
        });
    }
    if (words?.ordered) {
      const kept = pairs.filter(([i, j]) => i !== undefined && j !== undefined) as [number, number][];
      const now = [...kept].sort((a, b) => a[1] - b[1]);
      const was = [...kept].sort((a, b) => a[0] - b[0]);
      if (now.some((pair, i) => pair !== was[i])) {
        // By the numbers they had before, so the two orders can be read against each other.
        const inOrder = (list: [number, number][]) =>
          formatList(list.map(([i]) => (isObject(old[i]) && old[i].label ? String(old[i].label) : String(i + 1))));
        this.lines.push({
          setting: this.setting([...headings, words.label(this.at(after, keys))], t("routing.order")),
          before: inOrder(was),
          after: inOrder(now),
        });
      }
    }
  }
}

/** Pairs the items of two lists: by id, or by content where they have none (equal, then most alike, in order). */
function align(
  old: readonly unknown[],
  next: readonly unknown[],
  id?: string,
): [number | undefined, number | undefined][] {
  const left = new Set(next.keys());
  const to = new Map<number, number>();
  const pair = (i: number, j: number) => {
    to.set(i, j);
    left.delete(j);
  };
  const key = (v: unknown) => (id && isObject(v) && typeof v[id] === "string" ? (v[id] as string) : undefined);
  const texts = next.map((v) => structuralText(v));
  old.forEach((v, i) => {
    const own = key(v);
    const text = own === undefined ? structuralText(v) : "";
    for (const j of left)
      if (own === undefined ? key(next[j]) === undefined && texts[j] === text : key(next[j]) === own) return pair(i, j);
  });
  if (!id || (old.length <= MAX_ALIKE && next.length <= MAX_ALIKE)) {
    const parts = (v: unknown, at = ""): string[] =>
      isObject(v) ? Object.entries(v).flatMap(([k, x]) => parts(x, `${at}.${k}`)) : [`${at}=${structuralText(v)}`];
    // Items with ids that didn't match are different items; without ids, half alike is the same one, edited.
    old.forEach((v, i) => {
      if (to.has(i) || key(v) !== undefined) return;
      const own = new Set(parts(v));
      let best: { j: number; score: number } | undefined;
      for (const j of left) {
        if (key(next[j]) !== undefined) continue;
        const other = parts(next[j]);
        const score = other.filter((p) => own.has(p)).length / Math.max(own.size, other.length);
        if (score >= 0.5 && (!best || score > best.score)) best = { j, score };
      }
      if (best) pair(i, best.j);
    });
  }
  return [
    ...old.map((_, i): [number, number | undefined] => [i, to.get(i)]),
    ...[...left].map((j): [undefined, number] => [undefined, j]),
  ];
}
/** Comparing every pair of a long unkeyed list isn't worth the wait: past this, only equal items pair up. */
const MAX_ALIKE = 300;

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

function linesOf(kind: Kind, before: unknown, after: unknown, names: { before: Names; after: Names }): Line[] {
  const other = () => t("compare.otherData");
  const read = (words: Record<string, Words>, a: unknown, b: unknown, under = other) =>
    new Settings(words, names, under).compare(a, b);
  const both = <T>(of: (v: T) => unknown) =>
    [before === undefined ? undefined : of(before as T), after === undefined ? undefined : of(after as T)] as const;
  const custom = () => t("inspector.customProperties");
  switch (kind) {
    case "nodes":
      return [
        ...read(NODE_FIELDS, ...both<DiagramNode>(fields)),
        ...read(NODE_SETTINGS, ...both<DiagramNode>((n) => n.props), custom),
      ];
    case "edges":
      return [
        ...read(EDGE_FIELDS, ...both<DiagramEdge>(edgeFields)),
        ...read(EDGE_SETTINGS, ...both<DiagramEdge>((e) => e.props), custom),
      ];
    case "groups":
      return read(GROUP_FIELDS, ...both<DiagramGroup>(fields));
    case "annotations":
      return read(ANNOTATION_FIELDS, ...both<DiagramAnnotation>(fields));
    case "simulations":
      return read(SIMULATION_FIELDS, ...both<Simulation>(fields));
    case "diagram":
      return read(DIAGRAM_SETTINGS, before, after);
  }
}

/** x and y are one move to a person, and its numbers mean nothing: "Position: moved". */
function joinMoves(lines: Line[]): Line[] {
  const position = t("compare.position");
  const rest = lines.filter((l) => !(l.layout && l.setting === position));
  return rest.length === lines.length
    ? lines
    : [...rest, { setting: position, after: t("compare.moved"), layout: true }];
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

const STATUS_ORDER: readonly Status[] = ["added", "removed", "changed", "moved"];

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
  const own = (d: DiagramFile) =>
    Object.fromEntries(
      Object.entries(d).filter(
        // The format's number only follows from what the file uses, which is told already.
        ([key]) => key !== "format" && !(FIELDS as readonly string[]).includes(key),
      ),
    );
  if (diff.hasChanges || shift.x || shift.y) {
    const lines = linesOf("diagram", own(before), own(after), names);
    if (shift.x || shift.y)
      lines.push({ setting: t("compare.position"), after: t("compare.movedTogether"), layout: true });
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
      // What came or went already has its name and kind; where it's drawn goes without saying.
      const told =
        status === "added" || status === "removed" ? lines.filter((l) => !l.layout && !givenAway(kind, l)) : lines;
      found.push({
        key: `${kind}:${id}`,
        kind,
        id,
        // The engine calls any setting an update; where a line bends or how big a note is, is layout here.
        status: status === "changed" && told.every((l) => l.layout) ? "moved" : status,
        name: nameOf(kind, item, n ? names.after : names.before),
        type: typeOf(kind, item),
        ...(matched.guessed.has(id) ? { guessed: true } : {}),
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

/** Fields an added or removed thing's own name and kind already say. */
function givenAway(kind: Kind, line: Line): boolean {
  const said =
    kind === "nodes"
      ? [t("inspector.label"), t("inspector.stencil")]
      : kind === "edges"
        ? [
            t("compare.from"),
            t("compare.to"),
            t("inspector.relationship"),
            t("compare.relationChosenBy"),
            t("compare.groupChosenBy"),
          ]
        : kind === "groups"
          ? [t("inspector.label")]
          : kind === "annotations"
            ? [t("inspector.text"), t("compare.annotationKind")]
            : [t("inspector.title")];
  return said.includes(line.setting);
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
}
export function countEntries(entries: readonly Entry[]): Counts {
  const counts = { added: 0, removed: 0, changed: 0, moved: 0 };
  for (const e of entries) counts[e.status]++;
  return counts;
}
