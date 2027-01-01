import { t } from "../../i18n";
import { formatList } from "../../i18n/list";
import { LIMITS } from "../native";
import { MermaidError } from "./error";
import type { PEdge, PNode } from "./read";

// A Mermaid `sequenceDiagram` as components and connections. The syntax follows Mermaid's own grammar
// (packages/diagram-sequence/grammar/sequence.ebnf, January 2027) and its documentation. What becomes what:
//
// - A participant or actor, declared or only used, is a component.
// - A call (a solid arrow) is a Request, and `-)` a Message. The first one between two components makes the connection
//   and names it; the next ones in the same direction share it.
// - A dotted arrow between two components that are connected, either way, is a reply (or a retry): no connection of its
//   own. So is a solid one that ends its sender's activation (`B->>-A`), after a call the other way. A dotted arrow
//   between two that aren't connected yet is a Message, and a Request once something answers it.
// - A step of a component to itself is left out, as are blocks, notes, activations and the order of it all. `said` is the
//   one line that tells what was left out, and which lines couldn't be read.
//
// The text is untrusted: every scan is linear, names never become object keys, and labels are plain text.

export interface SequenceRead {
  nodes: Map<string, PNode>;
  edges: PEdge[];
  title?: string;
  description?: string;
  said: string;
}

/** Longer names and descriptions are cut, with "…". */
const MAX_TEXT = 500;
/** A message is often a whole URL or sentence, and the layout makes room for all of a connection's label. */
const MAX_LABEL = 60;
const MAX_ID = 64;
/** Participant data (`A@{ "type": "database" }`) longer than this isn't read. */
const MAX_DATA = 2000;
/** Unreadable lines named in the message; the rest are counted. */
const NAMED = 3;

const ENTITIES: Record<string, string> = Object.assign(Object.create(null) as Record<string, string>, {
  quot: '"',
  amp: "&",
  lt: "<",
  gt: ">",
  apos: "'",
  nbsp: " ",
  infin: "∞",
  hearts: "♥",
  larr: "←",
  rarr: "→",
  harr: "↔",
  hellip: "…",
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  euro: "€",
  pound: "£",
  times: "×",
  ne: "≠",
  le: "≤",
  ge: "≥",
  colon: ":",
  semi: ";",
  comma: ",",
  num: "#",
  lpar: "(",
  rpar: ")",
  lbrace: "{",
  rbrace: "}",
});

/** `#35;`, `#quot;` and HTML's own `&#35;` and `&quot;`. A name we don't know stays as it's written. */
const decode = (s: string) =>
  s.replace(/(?:&#|#|&)(\w{1,32});/g, (whole, name: string) => {
    if (!/^\d+$/.test(name)) return ENTITIES[name] ?? whole;
    const code = Number(name);
    const valid = code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return valid ? String.fromCodePoint(code) : whole;
  });

const HTML = new Set(
  (
    "a abbr b big blockquote br button center cite code del details div em embed font form h1 h2 h3 h4 h5 h6 hr i iframe " +
    "img input ins kbd label li link mark math meta object ol p pre q s samp script small span strike strong style sub " +
    "summary sup svg table tbody td th tr tt u ul var video audio"
  ).split(" "),
);

/** HTML tags go, and their text stays. `List<Order>` isn't HTML. */
const withoutTags = (s: string) =>
  s.replace(/<(\/?[a-z][^<>]*)>/gi, (whole, tag: string) =>
    tag.includes("=") || HTML.has(/^\/?([a-z0-9]{0,20})/i.exec(tag)![1].toLowerCase()) ? "" : whole,
  );

const cut = (s: string, max = MAX_TEXT) =>
  s.length > max
    ? `${s
        .slice(0, max - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()}…`
    : s;

/** A label as plain lines: `<br/>` breaks a line, and `wrap:` only tells Mermaid how to draw it. */
function plainLines(raw: string): string[] {
  return decode(withoutTags(raw.replace(/^\s*(?:no)?wrap:/i, "").replace(/<br\s*\/?>/gi, "\n")))
    .split("\n")
    .map((l) => cut(l.replace(/\s+/g, " ").trim()))
    .filter(Boolean);
}
const plain = (raw: string, max?: number) => cut(plainLines(raw).join(" "), max);

const DECLARES = /(?:create\s+)?(?:participant|actor)\s/iy;
const ACCESSIBLE = /acc(?:title|descr)\s*([:{])/iy;

/**
 * The statements with the line each starts on. A line break or `;` ends one (but not the `;` of `#59;`), `#` starts a
 * comment, and participant data may run over several lines.
 */
function* statements(src: string): Generator<{ text: string; line: number }> {
  let at = 0;
  let line = 1;
  const moveTo = (to: number) => {
    for (let n = src.indexOf("\n", at); n >= 0 && n < to; n = src.indexOf("\n", n + 1)) line++;
    at = to;
  };
  const endOfLine = (from: number) => {
    const end = src.indexOf("\n", from);
    return end < 0 ? src.length : end;
  };
  const stop = /[#&]\w{1,32};|[\n;#]|@\{/g;
  const space = /[\s;]*/y;
  const entity = /#\w{1,32};/y;
  // Once there's no end to a directive or a `{`, no later one has an end either.
  const missing = new Set<string>();
  const after = (close: string, from: number) => {
    const end = missing.has(close) ? -1 : src.indexOf(close, from);
    if (end < 0) missing.add(close);
    return end < 0 ? undefined : end + close.length;
  };
  for (;;) {
    space.lastIndex = at;
    space.exec(src);
    moveTo(space.lastIndex);
    if (at >= src.length) return;
    entity.lastIndex = at;
    if (src[at] === "%" || (src[at] === "#" && !entity.test(src))) {
      moveTo((src.startsWith("%%{", at) && after("}%%", at)) || endOfLine(at));
      continue;
    }
    const start = at;
    const from = line;
    ACCESSIBLE.lastIndex = at;
    const accessible = ACCESSIBLE.exec(src);
    if (accessible) {
      moveTo((accessible[1] === "{" && after("}", at)) || endOfLine(at));
      yield { text: src.slice(start, at).trim(), line: from };
      continue;
    }
    DECLARES.lastIndex = at;
    let data = DECLARES.test(src);
    let end = src.length;
    stop.lastIndex = at;
    for (let m = stop.exec(src); m; m = stop.exec(src)) {
      if (m[0] === "@{") {
        const close = data ? src.slice(m.index, m.index + MAX_DATA).indexOf("}") : -1;
        if (close > 0) stop.lastIndex = m.index + close + 1;
        data = false;
      } else if (m[0].length === 1) {
        end = m.index;
        break;
      }
    }
    moveTo(src[end] === "#" ? endOfLine(end) : end);
    yield { text: src.slice(start, end).trim(), line: from };
  }
}

// Every arrow in the documentation: `->` `->>` `-)` and their dotted forms with two dashes, both ways (`<<->>`), and the
// half arrows with their head at the end (`-|\` `-|/` `-\\` `-//`) or at the start (`/|-` `\|-` `//-` `\\-`).
const ARROW = /<<--?>>|--?>>|--?\|[\\/]|--?\\\\|--?\/\/|\/\|--?|\\\|--?|\/\/--?|\\\\--?|--?>|--?\)/;
// `-x` and `--x` may be part of a name (`front-xray`), so the others go first and this one needs its text.
const CROSS = /--?x/i;

interface Step {
  from: string;
  to: string;
  text: string;
  dotted: boolean;
  both: boolean;
  /** `-)`: the sender doesn't wait. */
  open: boolean;
  /** What follows the arrow: `+` starts the receiver's activation, `-` ends the sender's, `()` means nothing here. */
  mark?: string;
  /** A half arrow with its head at the start points at the name before it. */
  reversed: boolean;
}

/** A name can't hold what the syntax needs, unless it's written as an entity (`#58;`). */
const isName = (s: string) => !!s && !/[<>:,;@\n]/.test(s.replace(/#\w{1,32};/g, ""));

function readStep(s: string): Step | undefined {
  const colon = s.indexOf(":");
  const head = colon < 0 ? s : s.slice(0, colon);
  const m = ARROW.exec(head) ?? (colon < 0 ? null : CROSS.exec(head));
  if (!m) return;
  const arrow = m[0];
  let from = head.slice(0, m.index).trim();
  let to = head.slice(m.index + arrow.length).trim();
  // `()` is where the line meets a lifeline, and `+` or `-` starts or ends an activation.
  if (from.endsWith("()")) from = from.slice(0, -2).trim();
  const mark = /^(?:[+-]|\(\))/.exec(to)?.[0];
  if (mark) to = to.slice(mark.length).trim();
  if (!isName(from) || !isName(to) || from.endsWith("-") || to.startsWith("-") || ARROW.test(to)) return;
  return {
    from,
    to,
    text: colon < 0 ? "" : s.slice(colon + 1),
    dotted: arrow.includes("--"),
    both: arrow.startsWith("<<"),
    open: arrow.endsWith(")"),
    mark,
    reversed: /^[/\\]/.test(arrow),
  };
}

/** Participant data is YAML in braces; only its type and alias mean something here. */
function readData(body: string): { type?: string; alias?: string } {
  const field = (name: string) => {
    const m = new RegExp(`(?:^|[,\\s])["']?${name}["']?\\s*:\\s*(?:"([^"]*)"|'([^']*)'|([^,"']+))`).exec(body);
    return (m?.[1] ?? m?.[2] ?? m?.[3])?.trim() || undefined;
  };
  return { type: field("type"), alias: field("alias") };
}

const KEYWORD =
  /^(participant|actor|create|destroy|activate|deactivate|autonumber|note|box|loop|alt|else|opt|par_over|par|and|critical|option|break|rect|end|title|links|link|properties|details|acctitle|accdescr)(?=[\s:{]|$)/i;
/** What continues a block, and the blocks it can be in. */
const CONTINUES: Record<string, string[]> = { else: ["alt"], and: ["par", "par_over"], option: ["critical"] };

/** An id from a participant's name: no spaces or punctuation, and never a name every object has (`constructor`). */
function idFor(name: string): string {
  const id = decode(name)
    .slice(0, MAX_ID)
    .replace(/[^\p{L}\p{N}_$.-]+/gu, "-")
    .replace(/^-|-$/g, "");
  return !id || id in Object.prototype ? `participant-${id || "1"}` : id;
}

/** Reads a whole text whose first word is `sequenceDiagram`. Throws MermaidError when there's nothing to draw. */
export function readSequence(src: string): SequenceRead {
  const nodes = new Map<string, PNode>();
  const edges: PEdge[] = [];
  /** By the two ends' order: names may hold anything. `assumed` was made by a dotted arrow, so its kind is a guess. */
  const pairs = new Map<string, { kind: PEdge["kind"]; edge: PEdge; assumed?: boolean }[]>();
  const blocks: { kind: string; text: string; line: number }[] = [];
  const unread: { text: string; line: number }[] = [];
  let unreadCount = 0;
  let title: string | undefined;
  let description: string | undefined;
  const left = { shared: 0, own: 0, loops: 0, conditions: 0, parallel: 0, notes: 0, highlights: 0, boxes: 0 };
  const also = { activations: false, numbers: false, lifetimes: false, links: false };

  const cantRead = (st: { text: string; line: number }) => {
    unreadCount++;
    if (unread.length < NAMED) unread.push(st);
  };
  const participant = (name: string): PNode => {
    let n = nodes.get(name);
    if (!n) {
      if (nodes.size >= LIMITS.maxNodes)
        throw new MermaidError(t("mermaidImport.tooManyParticipants", { limit: LIMITS.maxNodes }));
      const lines = plainLines(name);
      n = { id: name, order: nodes.size, lines: lines.length ? lines : [cut(name)], want: idFor(name) };
      nodes.set(name, n);
    }
    return n;
  };

  const declare = (rest: string, actor: boolean): boolean => {
    let name = rest;
    let label: string | undefined;
    let data: { type?: string; alias?: string } = {};
    const at = rest.indexOf("@{");
    if (at >= 0) {
      const close = rest.indexOf("}", at);
      if (close < 0) return false;
      name = rest.slice(0, at);
      data = readData(rest.slice(at + 2, close));
      const end = rest.slice(close + 1).trim();
      if (end && !/^as(?:\s|$)/i.test(end)) return false;
      label = end.slice(2);
    } else {
      const as = /\sas(?:\s|$)/i.exec(rest);
      if (as) {
        name = rest.slice(0, as.index);
        label = rest.slice(as.index + 3);
      }
    }
    name = name.trim();
    if (!isName(name)) return false;
    const n = participant(name);
    // `as` wins over the data's own alias, as in Mermaid. People quote a label, though Mermaid shows the quotes.
    const lines = plainLines((label?.trim() || data.alias || "").replace(/^"([^"]*)"$/, "$1"));
    if (lines.length) n.lines = lines;
    if (data.type === "database") n.shape = "cylinder";
    else if (data.type === "queue") n.shape = "asym";
    else if (actor && !data.type) n.fallback = "client.user";
    return true;
  };

  const call = (step: Step) => {
    if (step.mark === "+" || step.mark === "-") also.activations = true;
    // Both are made in the order they're written in.
    const ends = [participant(step.from), participant(step.to)];
    const [first, second] = step.reversed ? ends.reverse() : ends;
    if (first === second) {
      left.own++;
      return;
    }
    const key = `${first.order},${second.order}`;
    const out = pairs.get(key) ?? [];
    const back = pairs.get(`${second.order},${first.order}`) ?? [];
    const joined = out.length + back.length > 0;
    if (joined && (step.dotted || step.both || (step.mark === "-" && !out.length))) {
      left.shared++;
      // Something answers, so the one that asked was waiting.
      if (!out.length) for (const c of back) if (c.assumed) c.edge.kind = c.kind = "sync";
      return;
    }
    const kind = step.open || (step.dotted && !step.both) ? "async" : "sync";
    const label = plain(step.text, MAX_LABEL) || undefined;
    let shares = out.find((c) => c.kind === kind || c.assumed);
    if (shares) {
      left.shared++;
      shares.edge.kind = shares.kind = kind;
      shares.edge.label ??= label;
    } else {
      if (edges.length >= LIMITS.maxEdges)
        throw new MermaidError(t("mermaidImport.tooManyConnections", { limit: LIMITS.maxEdges }));
      shares = { kind, edge: { from: first.id, to: second.id, label, kind } };
      edges.push(shares.edge);
      pairs.set(key, [...out, shares]);
    }
    shares.assumed = step.dotted && !step.both && !step.open;
  };

  /** False when the line isn't what its first word says. */
  const keyword = (word: string, st: { text: string; line: number }): boolean => {
    const rest = st.text.slice(word.length).trim();
    switch (word) {
      case "participant":
      case "actor":
        return declare(rest, word === "actor");
      case "create": {
        const m = /^(participant|actor)\s+/i.exec(rest);
        if (!m || !declare(rest.slice(m[0].length), m[1].toLowerCase() === "actor")) return false;
        return (also.lifetimes = true);
      }
      case "destroy":
        return isName(rest) && !ARROW.test(rest) && (also.lifetimes = true);
      case "activate":
      case "deactivate":
        return isName(rest) && !ARROW.test(rest) && (also.activations = true);
      case "autonumber":
        return /^(?:off|[\d.]+(?:\s+[\d.]+)?)?$/i.test(rest) && (also.numbers = true);
      case "note": {
        const m = /^(?:left\s+of|right\s+of|over)\s+([^:]+)/i.exec(rest);
        const over = m?.[1].split(",").map((name) => name.trim());
        if (!over || over.length > 2 || !over.every(isName)) return false;
        over.forEach(participant);
        left.notes++;
        return true;
      }
      case "links":
      case "link":
      case "properties":
      case "details": {
        const name = rest.split(":", 1)[0].trim();
        if (name.length === rest.length || !isName(name) || ARROW.test(name)) return false;
        participant(name);
        return (also.links = true);
      }
      case "title":
        title ??= plain(rest.replace(/^:/, "")) || undefined;
        return true;
      case "acctitle":
        return true;
      case "accdescr":
        description ??= plain(rest.replace(/^[:{]/, "").replace(/\}$/, "")) || undefined;
        return true;
      case "else":
      case "and":
      case "option":
        return CONTINUES[word].includes(blocks.at(-1)?.kind ?? "");
      case "end":
        return !rest && !!blocks.pop();
    }
    blocks.push({ kind: word, ...st });
    if (word === "loop") left.loops++;
    else if (word === "box") left.boxes++;
    else if (word === "rect") left.highlights++;
    else if (word.startsWith("par")) left.parallel++;
    else left.conditions++;
    return true;
  };

  for (const st of statements(src.replace(/sequenceDiagram/i, " ".repeat("sequenceDiagram".length)))) {
    const word = KEYWORD.exec(st.text)?.[1].toLowerCase();
    if (word && keyword(word, st)) continue;
    const step = readStep(st.text);
    if (step) call(step);
    else cantRead(st);
  }
  // A block without its `end`: the text may have been cut off.
  blocks.forEach(cantRead);

  const lines = unread.map(({ text, line }) =>
    t("mermaidImport.line", { line: String(line), text: text.length > 40 ? `${text.slice(0, 39)}…` : text }),
  );
  if (!nodes.size)
    throw new MermaidError(
      lines.length ? t("mermaidImport.nothingRead", { first: lines[0] }) : t("mermaidImport.empty"),
    );

  const things = [
    edges.length ? t("mermaidImport.order") : "",
    left.shared ? t("mermaidImport.shared", { count: left.shared }) : "",
    left.own ? t("mermaidImport.ownSteps", { count: left.own }) : "",
    left.loops ? t("mermaidImport.loops", { count: left.loops }) : "",
    left.conditions ? t("mermaidImport.conditions", { count: left.conditions }) : "",
    left.parallel ? t("mermaidImport.parallel", { count: left.parallel }) : "",
    left.notes ? t("mermaidImport.notes", { count: left.notes }) : "",
    left.boxes ? t("mermaidImport.boxes", { count: left.boxes }) : "",
    left.highlights ? t("mermaidImport.highlights", { count: left.highlights }) : "",
    also.activations ? t("mermaidImport.activations") : "",
    also.numbers ? t("mermaidImport.numbers") : "",
    also.lifetimes ? t("mermaidImport.lifetimes") : "",
    also.links ? t("mermaidImport.links") : "",
  ].filter(Boolean);
  const more = unreadCount - lines.length;
  const said = [
    unreadCount
      ? t("mermaidImport.unread", {
          count: unreadCount,
          lines: formatList(more ? [...lines, t("mermaidImport.more", { count: more })] : lines),
        })
      : "",
    things.length ? t("mermaidImport.leftOut", { things: formatList(things) }) : "",
  ];
  return { nodes, edges, title, description, said: said.filter(Boolean).join(" ") };
}
