import { parse as parseYaml } from "yaml";
import { MERMAID_BRACKETS, MERMAID_ALIASES, type MermaidShape } from "./shapes";
import {
  DIAGRAM_FORMAT,
  type DiagramEdge,
  type DiagramFile,
  type DiagramGroup,
  type DiagramNode,
} from "../../model/types";
import { catalog } from "../../stencils/catalog";
import { cylinderStencils } from "../../stencils/exportShape";
import { estimateCardSize } from "../../canvas/nodes/size";
import { allOrders, fewestCrossings } from "../../editor/fewestCrossings";
import { layeredLayout } from "../../editor/layout";
import type { Order } from "../../editor/layerOrder";
import { boundaryAround } from "../../editor/arrange";
import { FALLBACK_STENCIL_ID, inferStencil } from "../infer";
import { LIMITS, tooLargeMessage } from "../native";
import { META_PREFIX, type MermaidMeta } from "./write";
import { MermaidError } from "./error";
import { clean, readSequence } from "./sequence";
import { looksLikeMermaid, mermaidBlocks, mermaidStart } from "../sniff";
import { t } from "../../i18n";
import { DEPENDENCY_RELATIONS, RELATION_META, isEdgeRelation, type DependencyRelation } from "../../model/relations";

/** "reads secrets: Key Vault Secrets User" -> secret + the rest; also a bare relation word ("secret"). */
export function readDependencyLabel(
  label: string | undefined,
): { relation: DependencyRelation; label?: string } | undefined {
  if (!label) return undefined;
  const text = label.trim();
  const lower = text.toLowerCase();
  for (const r of DEPENDENCY_RELATIONS) {
    for (const word of [RELATION_META[r].implicit, RELATION_META[r].label.toLowerCase(), r]) {
      if (lower === word) return { relation: r };
      if (lower.startsWith(`${word}:`)) return { relation: r, label: text.slice(word.length + 1).trim() || undefined };
    }
  }
  return undefined;
}

// Mermaid flowchart -> diagrams/v1. Supports `flowchart` / `graph` with any direction, node shapes,
// quoted / markdown labels, `-->`, `---`, `-.->`, `==>`, `--o`, `--x`, `<-->`, labels written as
// `-->|text|` or `-- text -->`, chains (`a --> b --> c`), `&` lists and nested `subgraph ... end`.
// A `sequenceDiagram` is read in ./sequence.ts and drawn here in the same way.
// Styling statements (classDef, style, linkStyle, click...) are ignored. Positions come from the
// editor's layered auto-layout; stencils from our metadata comment, else label keywords.

export { MermaidError };

export interface MermaidImportResult {
  diagram: DiagramFile;
  warnings: string[];
}

export interface PNode {
  id: string;
  label?: string;
  yamlLabel?: boolean;
  shape?: MermaidShape;
  group?: string;
  order: number;
  /** From a sequence diagram (./sequence.ts): its label as plain lines, the id it gets, and what it is when nothing says. */
  lines?: string[];
  want?: string;
  fallback?: string;
}

export interface PEdge {
  from: string;
  to: string;
  label?: string;
  kind: "async" | "sync";
}

interface PGroup {
  id: string;
  label: string;
  parent?: string;
}

/** What either kind of diagram was read as, before it's drawn. */
interface Parsed {
  nodes: Map<string, PNode>;
  edges: PEdge[];
  groups: Map<string, PGroup>;
  direction: "LR" | "TB";
  title: string;
  description?: string;
  meta?: MermaidMeta;
  /** Every connection carries messages: a label such as "config" doesn't make it a dependency. */
  flows?: boolean;
  warnings: string[];
}

const stencilIds = new Set(catalog.map((s) => s.id));

const ID = /[\p{L}\p{N}_$]+(?:[-.][\p{L}\p{N}_$]+)*/uy;

/** Mermaid entity codes (#quot; / #35;) and markdown-string backticks. */
function cleanLabel(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) s = s.slice(1, -1);
  if (s.startsWith("`") && s.endsWith("`") && s.length >= 2) s = s.slice(1, -1).replace(/\*\*|__|\*|_/g, "");
  return s
    .replace(/#quot;/g, '"')
    .replace(/#amp;/g, "&")
    .replace(/#lt;/g, "<")
    .replace(/#gt;/g, ">")
    .replace(/#(\d+);/g, (_m, d: string) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

const labelLines = (label: string, yamlLabel = false) =>
  (yamlLabel ? label : label.replace(/\\n/g, "\n"))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** Classic labels use literal backslashes; only shape attributes use YAML scalar quoting. */
class QuoteState {
  quote: string | undefined;
  constructor(readonly syntax: "classic" | "attributes") {}
  /** Returns the last consumed index, or undefined for syntax outside quotes. */
  consume(source: string, index: number): number | undefined {
    const c = source[index];
    if (this.quote) {
      if (this.syntax === "attributes" && this.quote === '"' && c === "\\") return index + 1;
      if (c === this.quote) {
        if (this.syntax === "attributes" && this.quote === "'" && source[index + 1] === "'") return index + 1;
        this.quote = undefined;
      }
      return index;
    }
    if (c !== '"' && c !== "'") return;
    let previous = index - 1;
    while (previous >= 0 && /\s/.test(source[previous])) previous--;
    if (this.syntax === "classic" ? c === '"' : source[previous] === ":") {
      this.quote = c;
      return index;
    }
  }
}

/** Splits source into statements: newlines and top-level `;` (not inside quotes or brackets). */
function statements(src: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  src.split(/\r?\n/).forEach((rawLine, i) => {
    const line = rawLine.trim();
    if (!line || line.startsWith("%%")) return;
    let depth = 0;
    let quote = new QuoteState("classic");
    let attributesAt: number | undefined;
    let pipeLabel = false;
    let start = 0;
    for (let j = 0; j < line.length; j++) {
      const c = line[j];
      const consumed = quote.consume(line, j);
      if (consumed !== undefined) {
        j = consumed;
        continue;
      }
      if (c === "|" && depth === 0) pipeLabel = !pipeLabel;
      if ("[({".includes(c)) {
        depth++;
        if (c === "{" && line[j - 1] === "@" && depth === 1 && !pipeLabel) {
          attributesAt = depth;
          quote = new QuoteState("attributes");
        }
      } else if ("])}".includes(c)) {
        if (c === "}" && depth === attributesAt) {
          quote = new QuoteState("classic");
          attributesAt = undefined;
        }
        depth = Math.max(0, depth - 1);
      } else if (depth === 0 && c === ";") {
        const s = line.slice(start, j).trim();
        if (s) out.push({ text: s, line: i + 1 });
        start = j + 1;
      }
    }
    const rest = line.slice(start).trim();
    if (rest) out.push({ text: rest, line: i + 1 });
  });
  return out;
}

// Statements we skip: styling, interaction and accessibility directives, matched as whole keywords so
// node ids that merely start with one (clickstream, classifier, styles_db) still parse, and comments.
const DIRECTIVE = /^(?:(?:classdef|class|style|linkstyle|click|direction)(?:\s|$)|acc(?:title|descr)\s*[:{]|%%)/i;

// Links: plain forms, then forms with the label in the middle. Groups: 1 = "<", 2 = body.
const LINK_PLAIN = /\s*(<)?(-{2,}>|-{3,}|={2,}>|={3,}|-\.+->|-\.+-|~{3,}|-{2,}[ox]|={2,}[ox]|-\.+-[ox])/y;
const LINK_TEXT =
  /\s*(<)?(--|==|-\.)\s*(?![->=.])([^|]*?)\s*(-{2,}>|-{3,}|={2,}>|={3,}|\.+->|\.+-|-{2,}[ox]|={2,}[ox])/y;
const PIPE = /\s*\|([^|]*)\|/y;

class Scanner {
  i = 0;
  constructor(
    readonly s: string,
    readonly line: number,
  ) {}
  ws() {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }
  done() {
    this.ws();
    return this.i >= this.s.length;
  }
  fail(msg: string): never {
    throw new MermaidError(`Line ${this.line}: ${msg} near “${this.s.slice(this.i, this.i + 24)}”.`);
  }
  match(re: RegExp): RegExpExecArray | null {
    re.lastIndex = this.i;
    const m = re.exec(this.s);
    if (m) this.i = re.lastIndex;
    return m;
  }
  /** The closing brace belongs to the attributes, never to a quoted label inside them. */
  attributes(): string {
    const start = this.i;
    const quote = new QuoteState("attributes");
    for (; this.i < this.s.length; this.i++) {
      const c = this.s[this.i];
      const consumed = quote.consume(this.s, this.i);
      if (consumed !== undefined) {
        this.i = consumed;
        continue;
      }
      if (c === "}") return this.s.slice(start, this.i++);
    }
    return this.fail("Unclosed shape attributes");
  }
  /** Reads up to (not including) `close`, honouring a leading quoted string. */
  until(close: string): string {
    this.ws();
    if (this.s[this.i] === '"') {
      const end = this.s.indexOf('"', this.i + 1);
      if (end === -1) this.fail("Unclosed quote");
      const text = this.s.slice(this.i, end + 1);
      this.i = end + 1;
      this.ws();
      if (!this.s.startsWith(close, this.i)) this.fail(`Expected “${close}”`);
      this.i += close.length;
      return text;
    }
    const end = this.s.indexOf(close, this.i);
    if (end === -1) this.fail(`Expected “${close}”`);
    const text = this.s.slice(this.i, end);
    this.i = end + close.length;
    return text;
  }
}

const countLines = (s: string) => s.split("\n").length - 1;

/** The kinds of Mermaid diagram we know by name and can't read. */
const OTHER_KINDS =
  /^(?:classDiagram|stateDiagram|erDiagram|gantt|pie|journey|mindmap|timeline|gitGraph|C4|quadrantChart|xychart|sankey|block|packet|architecture|kanban|requirement|radar|treemap|zenuml)/i;

/** The title in the front matter. Ours is written as JSON (src/trace/mermaid.ts), so quotes in it are escaped. */
function frontTitle(front: string): string | undefined {
  const raw = /^[ \t]*title:(.+)$/m.exec(front)?.[1].trim();
  if (raw?.startsWith('"')) {
    try {
      const title: unknown = JSON.parse(raw);
      if (typeof title === "string") return clean(title, Infinity);
    } catch {
      // Not JSON: as it's written, without its quotes.
    }
  }
  return raw && clean(raw.replace(/^["']|["']$/g, ""), Infinity);
}

export function parseMermaid(src: string, fallbackTitle = "Imported diagram"): MermaidImportResult {
  if (src.length > LIMITS.maxTextChars) throw new MermaidError(tooLargeMessage(src.length));
  const warnings: string[] = [];
  let text = src;
  let line = 1;
  // Markdown, such as a README: its first diagram we can read.
  const blocks = looksLikeMermaid(src) ? [] : mermaidBlocks(src);
  if (blocks.length) {
    ({ text, line } = blocks.find((b) => looksLikeMermaid(b.text)) ?? blocks[0]);
    if (blocks.length > 1) warnings.push(t("mermaidImport.firstOfMany", { count: blocks.length }));
  }
  const { at, front } = mermaidStart(text);
  const title = front === undefined ? undefined : frontTitle(front);
  // Our metadata comment (written by diagramToMermaid) restores ids, stencils and tones. It may come before the header.
  let meta: MermaidMeta | undefined;
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith(META_PREFIX)) {
      try {
        meta = JSON.parse(t.slice(META_PREFIX.length));
      } catch {
        warnings.push("The diagrams metadata comment couldn't be read; stencils were guessed from labels.");
      }
    }
  }
  // The same line numbers as in the text that was opened, for what can't be read.
  line += countLines(text.slice(0, at));
  text = "\n".repeat(line - 1) + text.slice(at);

  if (/^\s*sequenceDiagram\b/i.test(text)) {
    const read = readSequence(text);
    const said = [...warnings, read.said].filter(Boolean).join(" ");
    return buildDiagram({
      nodes: read.nodes,
      edges: read.edges,
      groups: new Map(),
      direction: "LR",
      title: read.title || clean(title ?? "") || fallbackTitle,
      description: read.description,
      // Its names are a flowchart's, but private stays private.
      meta: meta && { v: 1, nodes: {}, private: meta.private },
      flows: true,
      // One line: the message after an import shows only the first.
      warnings: said ? [said] : [],
    });
  }

  const stmts = statements(text);
  const header = stmts.shift();
  const hm = header && /^(flowchart|graph)(?:\s+(TB|TD|BT|RL|LR))?\s*$/i.exec(header.text);
  if (!hm) {
    const kind = /^[a-z][\w-]{0,40}/i.exec(header?.text ?? "")?.[0] ?? "";
    throw new MermaidError(
      OTHER_KINDS.test(kind) ? t("mermaidImport.otherKind", { kind }) : t("mermaidImport.notMermaid"),
    );
  }
  const dir = (hm[2] ?? "TB").toUpperCase();
  const direction: "LR" | "TB" = dir === "LR" || dir === "RL" ? "LR" : "TB";

  const nodes = new Map<string, PNode>();
  const edges: PEdge[] = [];
  const groups = new Map<string, PGroup>();
  const stack: string[] = [];
  let hidden = 0;
  let linkWork = 0;

  const touch = (id: string): PNode => {
    let n = nodes.get(id);
    if (!n) {
      if (nodes.size >= LIMITS.maxNodes) throw new MermaidError("This flowchart exceeds the node budget.");
      n = { id, order: nodes.size };
      nodes.set(id, n);
    }
    if (!n.group && stack.length) n.group = stack[stack.length - 1];
    return n;
  };

  const readNode = (sc: Scanner): string => {
    sc.ws();
    const m = sc.match(ID);
    if (!m) sc.fail("Expected a node id");
    const id = m![0];
    if (groups.has(id)) return id;
    const n = touch(id);
    // New-style shape data: A@{ shape: cyl, label: "Orders" }
    if (sc.s.startsWith("@{", sc.i)) {
      sc.i += 2;
      const body = sc.attributes();
      const shape = /shape\s*:\s*([\w-]+)/.exec(body)?.[1];
      const label = /label\s*:\s*("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,}]+)/.exec(body);
      if (shape) n.shape = MERMAID_ALIASES.get(shape);
      if (label) {
        n.yamlLabel = true;
        try {
          const decoded: unknown =
            label[1].startsWith('"') || label[1].startsWith("'") ? parseYaml(label[1]) : label[1];
          if (typeof decoded !== "string") throw new MermaidError("Invalid quoted shape label");
          n.label = cleanLabel(decoded);
        } catch {
          sc.fail("Invalid quoted shape label");
        }
      }
    } else {
      for (const {
        brackets: [open, close],
        importAs: shape,
      } of MERMAID_BRACKETS) {
        if (!sc.s.startsWith(open, sc.i)) continue;
        const save = sc.i;
        sc.i += open.length;
        try {
          n.label = cleanLabel(sc.until(close));
          n.shape = shape;
          break;
        } catch {
          sc.i = save; // e.g. "[/" opener with a "\]" closer: try the next form
        }
      }
    }
    sc.match(/:::[\w-]+/y);
    return id;
  };

  const readList = (sc: Scanner): string[] => {
    const ids = [readNode(sc)];
    while (sc.match(/\s*&\s*/y)) ids.push(readNode(sc));
    return ids;
  };

  for (const st of stmts) {
    const t = st.text;
    const kw = t.split(/\s+/)[0].toLowerCase();
    if (kw === "subgraph") {
      const rest = t.slice("subgraph".length).trim();
      const m = /^([\p{L}\p{N}_$.-]+)\s*\[\s*(.*?)\s*\]\s*$/u.exec(rest);
      let id: string;
      let label: string;
      if (m) {
        id = m[1];
        label = cleanLabel(m[2]);
      } else if (/^"/.test(rest)) {
        label = cleanLabel(rest);
        id = `sg-${groups.size + 1}`;
      } else if (/^[\p{L}\p{N}_$.-]+$/u.test(rest)) {
        id = rest;
        label = rest;
      } else {
        label = rest || `Group ${groups.size + 1}`;
        id = `sg-${groups.size + 1}`;
      }
      if (groups.has(id)) id = `${id}-${groups.size + 1}`;
      if (groups.size >= LIMITS.maxGroups) throw new MermaidError("This flowchart exceeds the group budget.");
      groups.set(id, { id, label, parent: stack[stack.length - 1] });
      stack.push(id);
      continue;
    }
    if (kw === "end") {
      if (!stack.length) warnings.push(`Line ${st.line}: “end” without a subgraph was ignored.`);
      stack.pop();
      continue;
    }
    if (DIRECTIVE.test(t)) continue;

    const sc = new Scanner(t, st.line);
    let left = readList(sc);
    while (!sc.done()) {
      let m = sc.match(LINK_PLAIN);
      let label: string | undefined;
      let body: string;
      if (m) {
        body = m[2];
        const pipe = sc.match(PIPE);
        if (pipe) label = cleanLabel(pipe[1]);
      } else {
        m = sc.match(LINK_TEXT);
        if (!m) sc.fail("Expected an arrow like -->, -.-> or ==>");
        body = m![2] + m![4];
        label = cleanLabel(m![3]);
      }
      const right = readList(sc);
      if (body.startsWith("~")) {
        hidden++;
      } else {
        const product = left.length * right.length;
        if (product > LIMITS.maxEdges - linkWork)
          throw new MermaidError("This flowchart exceeds the edge budget before link expansion.");
        linkWork += product;
        const kind = body.includes(".") ? "async" : "sync";
        for (const from of left) {
          for (const to of right) {
            if (groups.has(from) || groups.has(to)) {
              warnings.push(`Line ${st.line}: links to a subgraph aren't supported and were skipped.`);
              continue;
            }
            edges.push({ from, to, label: label || undefined, kind });
          }
        }
      }
      left = right;
    }
  }
  if (stack.length) warnings.push("A subgraph was never closed with “end”; it was closed at the end of the file.");
  if (hidden) warnings.push(`${hidden} invisible link${hidden === 1 ? " was" : "s were"} ignored.`);
  if (!nodes.size) throw new MermaidError("This flowchart has no nodes.");

  return buildDiagram({
    nodes,
    edges,
    groups,
    direction,
    title: title || meta?.title || fallbackTitle,
    description: meta?.description,
    meta,
    warnings,
  });
}

/** Gives what was read its stencils, ids and places. */
function buildDiagram(parsed: Parsed): MermaidImportResult {
  const { nodes, edges, groups, direction, title, description, meta, flows, warnings } = parsed;
  const metaNodes = meta?.nodes ?? {};
  const metaGroups = meta?.groups ?? {};
  const idMap = new Map<string, string>();
  // Node and group ids are separate namespaces in the file format.
  const claimer = () => {
    const taken = new Set<string>();
    return (want: string) => {
      let id = want;
      for (let k = 2; taken.has(id); k++) id = `${want}-${k}`;
      taken.add(id);
      return id;
    };
  };
  const claim = claimer();
  const claimGroup = claimer();
  const outGroups: DiagramGroup[] = [...groups.values()].map((g) => {
    const m = metaGroups[g.id];
    return {
      id: claimGroup(m?.[0] ?? g.id),
      label: g.label,
      tone: m?.[1] ?? inferTone(g.label),
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    };
  });
  const groupIdMap = new Map([...groups.keys()].map((k, i) => [k, outGroups[i].id]));

  const outNodes: DiagramNode[] = [...nodes.values()]
    .sort((a, b) => a.order - b.order)
    .map((n) => {
      const lines = n.lines ?? labelLines(n.label ?? n.id, n.yamlLabel);
      const m = metaNodes[n.id];
      const id = claim(m?.[0] ?? n.want ?? n.id);
      idMap.set(n.id, id);
      const known = m?.[1] && stencilIds.has(m[1]) ? m[1] : undefined;
      const inferred = inferStencil(lines.join(" ")) ?? (n.label || n.lines ? undefined : inferStencil(n.id));
      const byShape = n.shape === "cylinder" ? "generic.database" : n.shape === "asym" ? "generic.queue" : undefined;
      // A cylinder is a store: a named product wins, and so does a generic store, but not another generic keyword.
      const named =
        inferred && (!inferred.startsWith("generic.") || cylinderStencils.has(inferred)) ? inferred : undefined;
      const stencil =
        known ??
        (byShape === "generic.database"
          ? (named ?? byShape)
          : (inferred ?? byShape ?? n.fallback ?? FALLBACK_STENCIL_ID));
      return {
        id,
        stencil,
        label: lines[0] ?? n.id,
        ...(lines.length > 1 ? { sublabel: lines.slice(1).join(" · ") } : {}),
        x: 0,
        y: n.order * 10,
        ...(n.group ? { group: groupIdMap.get(n.group) } : {}),
      };
    });

  const outEdges: DiagramEdge[] = edges.map((e, i) => {
    // A dotted link whose label starts with a relationship's implicit label ("reads secrets: ...")
    // is that dependency; our metadata says so exactly. Anything else stays a message, as before.
    const saved: unknown = meta?.relations?.[i];
    const read = e.kind === "async" && !flows ? readDependencyLabel(e.label) : undefined;
    const relation = meta ? (isEdgeRelation(saved) && saved !== "flow" ? saved : undefined) : read?.relation;
    const label = relation && read?.relation === relation ? read.label : e.label;
    return {
      id: meta?.edges?.[i] ?? `e${i + 1}-${idMap.get(e.from)}-${idMap.get(e.to)}`,
      from: idMap.get(e.from)!,
      to: idMap.get(e.to)!,
      ...(label ? { label } : {}),
      kind: relation && Array.isArray(meta?.syncDependencies) && meta.syncDependencies.includes(i) ? "sync" : e.kind,
      ...(relation ? { relation } : {}),
    };
  });
  const usedEdgeIds = new Set<string>();
  for (const e of outEdges) {
    let id = e.id;
    for (let k = 2; usedEdgeIds.has(id); k++) id = `${e.id}-${k}`;
    e.id = id;
    usedEdgeIds.add(id);
  }

  layout(outNodes, outEdges, outGroups, direction);

  const diagram: DiagramFile = {
    format: DIAGRAM_FORMAT,
    title,
    ...(description ? { description } : {}),
    // Fails closed, like the file format's "private".
    ...(meta?.private !== undefined && (meta.private as unknown) !== false ? { private: true } : {}),
    // Validated with the rest of the file (validateDiagram).
    ...(meta?.checks !== undefined ? { checks: meta.checks } : {}),
    ...(meta?.prices !== undefined ? { prices: meta.prices } : {}),
    direction,
    ...(outGroups.length ? { groups: outGroups } : {}),
    nodes: outNodes,
    edges: outEdges,
  };
  return { diagram, warnings };
}

const NODE_W = 220;
const NODE_H = 72;

/** The order in every layer that makes the fewest lines cross. Writes the positions into `nodes` and `groups`. */
function layout(nodes: DiagramNode[], edges: DiagramEdge[], groups: DiagramGroup[], direction: "LR" | "TB") {
  const picked = fewestCrossings(
    [undefined, ...allOrders(edges.length)].map((order) => () => {
      const copy = { nodes: nodes.map((n) => ({ ...n })), groups: groups.map((g) => ({ ...g })) };
      layoutWith(copy.nodes, edges, copy.groups, direction, order);
      return copy;
    }),
    (d) => ({
      ...d,
      nodes: d.nodes.map((n) => ({ ...n, ...estimateCardSize(n.label, n.sublabel) })),
      edges,
      direction,
    }),
  )!;
  picked.nodes.forEach((n, i) => Object.assign(nodes[i], n));
  picked.groups.forEach((g, i) => Object.assign(groups[i], g));
}

/** Layered layout, then members of the same subgraph are kept adjacent within each layer. */
function layoutWith(
  nodes: DiagramNode[],
  edges: DiagramEdge[],
  groups: DiagramGroup[],
  direction: "LR" | "TB",
  order: Order,
) {
  const pos = layeredLayout({ nodes, edges, direction, order });
  const along = (p: { x: number; y: number }) => (direction === "LR" ? p.x : p.y);
  const across = (p: { x: number; y: number }) => (direction === "LR" ? p.y : p.x);
  const layers = new Map<number, DiagramNode[]>();
  for (const n of nodes) {
    const p = pos.get(n.id)!;
    const key = along(p);
    layers.set(key, [...(layers.get(key) ?? []), n]);
  }
  const groupOrder = new Map(groups.map((g, i) => [g.id, i]));
  for (const members of layers.values()) {
    const slots = members.map((n) => across(pos.get(n.id)!)).sort((a, b) => a - b);
    const sorted = [...members].sort((a, b) => {
      const ga = a.group ? groupOrder.get(a.group)! : -1;
      const gb = b.group ? groupOrder.get(b.group)! : -1;
      return ga - gb || across(pos.get(a.id)!) - across(pos.get(b.id)!);
    });
    sorted.forEach((n, i) => {
      const p = pos.get(n.id)!;
      pos.set(n.id, direction === "LR" ? { x: p.x, y: slots[i] } : { x: slots[i], y: p.y });
    });
  }
  // Leave room above for the first boundary's label.
  const top = groups.length ? 64 : 0;
  for (const n of nodes) {
    const p = pos.get(n.id)!;
    n.x = p.x + (groups.length ? 40 : 0);
    n.y = p.y + top;
  }
  for (const g of groups) {
    const boxes = nodes
      .filter((n) => n.group === g.id)
      .map((n) => ({ id: n.id, x: n.x, y: n.y, width: NODE_W, height: NODE_H }));
    if (!boxes.length) {
      Object.assign(g, { x: 40, y: 40, width: NODE_W + 80, height: NODE_H + 104 });
      continue;
    }
    Object.assign(g, boundaryAround(boxes));
  }
}

function inferTone(label: string): DiagramGroup["tone"] {
  const l = label.toLowerCase();
  if (/aws|amazon/.test(l)) return "aws";
  if (/azure/.test(l)) return "azure";
  if (/gcp|google/.test(l)) return "gcp";
  if (/k8s|kubernetes|aks|eks|gke|cluster/.test(l)) return "k8s";
  if (/on.?prem|data ?cent/.test(l)) return "onprem";
  return "neutral";
}

export { looksLikeMermaid } from "../sniff";
