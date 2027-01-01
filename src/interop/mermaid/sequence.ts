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
/** After this many without an end, data over several lines isn't looked for: each costs MAX_DATA steps. */
const MAX_OPEN = 100;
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

/** `#35;`, `#quot;` and HTML's own `&#35;` and `&quot;`. In `R&D;` the `;` ends the statement, as it does in Mermaid. */
const ENTITY = `#\\w{1,32};|&(?:#\\d{1,7}|${Object.keys(ENTITIES).join("|")});`;
const entities = new RegExp(ENTITY, "g");

const decode = (s: string) =>
  s.replace(entities, (whole) => {
    const name = whole.replace(/^&?#?/, "").slice(0, -1);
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

// The same as in src/collab/presence.ts, without the ones that are spaces.
// eslint-disable-next-line no-control-regex -- stripping control and bidi-override characters is the point.
const CONTROL = /[\x00-\x08\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

const cut = (s: string, max = MAX_TEXT) =>
  s.length > max
    ? `${s
        .slice(0, max - 1)
        .replace(/[\uD800-\uDBFF]$/, "")
        .trimEnd()}…`
    : s;

/** One line of text, without characters that hide or turn around what's beside them. */
export const clean = (s: string, max?: number) => cut(s.replace(CONTROL, "").replace(/\s+/g, " ").trim(), max);

/** A label as plain lines: `<br/>` breaks a line, and `wrap:` only tells Mermaid how to draw it. */
function plainLines(raw: string): string[] {
  return decode(withoutTags(raw.replace(/^\s*(?:no)?wrap:/i, "").replace(/<br\s*\/?>/gi, "\n")))
    .split("\n")
    .map((l) => clean(l))
    .filter(Boolean);
}
const plain = (raw: string, max?: number) => cut(plainLines(raw).join(" "), max);

const DECLARES = /(?:create\s+)?(?:participant|actor)\s/iy;
const ACCESSIBLE = /acc(?:title|descr)\s*([:{])/iy;

/** Where the participant data whose `@{` is at `at` ends (its `}`), or -1. A `}` in quotes doesn't end it. */
function dataEnd(s: string, at: number): number {
  let quote = "";
  // What a quote may follow: in `Bob's` it's only a letter.
  let opens = true;
  const end = Math.min(s.length, at + MAX_DATA);
  for (let i = at + 2; i < end; i++) {
    const c = s.charAt(i);
    if (quote) {
      if (c === "\\" && quote === '"') i++;
      else if (c === quote) quote = "";
    } else if (c === "}") return i;
    else if (opens && (c === '"' || c === "'")) quote = c;
    if (c !== " " && c !== "\t" && c !== "\r") opens = c === ":" || c === "," || c === "\n";
  }
  return -1;
}

/** Without `%%{init: …}%%`, which may be anywhere and over several lines. The lines keep their numbers. */
function withoutDirectives(src: string): string {
  let out = "";
  let at = 0;
  for (;;) {
    const open = src.indexOf("%%{", at);
    const close = open < 0 ? -1 : src.indexOf("}%%", open);
    if (close < 0) return out + src.slice(at);
    out += src.slice(at, open) + src.slice(open, close).replace(/[^\n]+/g, "");
    at = close + 3;
  }
}

interface Statement {
  text: string;
  line: number;
  /** What a `#` cut off: for Mermaid it's a comment, also in "Issue #42". */
  after?: string;
}

/**
 * The statements with the line each starts on. A line break or `;` ends one (but not the `;` of `#59;`), `#` starts a
 * comment, and participant data may run over several lines.
 */
function* statements(src: string): Generator<Statement> {
  let at = 0;
  let line = 1;
  // Every search forward is kept until it's passed. Looking again for each statement would take forever.
  const nextLine = (from: number) => {
    const n = src.indexOf("\n", from);
    return n < 0 ? src.length : n;
  };
  let newline = nextLine(0);
  const moveTo = (to: number) => {
    for (; newline < to; newline = nextLine(newline + 1)) line++;
    at = to;
  };
  const endOfLine = (from: number) => (from <= newline ? newline : nextLine(from));
  const stop = new RegExp(`${ENTITY}|[\\n;#:]|@\\{|[ \\t]as[ \\t]`, "gi");
  const space = /[\s;]*/y;
  const entity = /#\w{1,32};/y;
  // After the last `}`, no description or data has an end.
  const lastBrace = src.lastIndexOf("}");
  let open = 0;
  for (;;) {
    space.lastIndex = at;
    space.exec(src);
    moveTo(space.lastIndex);
    if (at >= src.length) return;
    const start = at;
    const from = line;
    entity.lastIndex = at;
    if (src[at] === "%" || (src[at] === "#" && !entity.test(src))) {
      moveTo(endOfLine(at));
      // Mermaid takes one % for a comment too, but its documentation asks for two: it may be a mistake.
      if (src[start] === "%" && src[start + 1] !== "%") yield { text: src.slice(start, at).trim(), line: from };
      continue;
    }
    ACCESSIBLE.lastIndex = at;
    const accessible = ACCESSIBLE.exec(src);
    if (accessible) {
      const close = accessible[1] === "{" && at < lastBrace ? src.indexOf("}", at) : -1;
      moveTo(close < 0 ? endOfLine(at) : close + 1);
      yield { text: src.slice(start, at).trim(), line: from };
      continue;
    }
    DECLARES.lastIndex = at;
    const declares = DECLARES.test(src);
    // In `participant A #1` and `A #1->>B: hi` the # is part of the name. After `as`, the data or `:` it isn't.
    let named = !declares && KEYWORD.test(src.slice(at, at + 20));
    let hash = -1;
    let end = src.length;
    stop.lastIndex = at;
    for (let m = stop.exec(src); m; m = stop.exec(src)) {
      if (m[0] === "@{") {
        if (named || !declares) continue;
        named = true;
        if (m.index > lastBrace || open >= MAX_OPEN) continue;
        const close = dataEnd(src, m.index);
        if (close < 0) open++;
        else stop.lastIndex = close + 1;
      } else if (m[0] === ":" || /^\sas/i.test(m[0])) named ||= declares === (m[0] !== ":");
      else if (m[0] === "#" && !named) hash = hash < 0 ? m.index : hash;
      else if (m[0].length === 1) {
        end = m.index;
        break;
      }
    }
    // `A->>B # later` has no `:`. Then it's a comment after all.
    if (!named && !declares && hash >= 0) end = hash;
    const text = src.slice(start, end).trim();
    const cut = src[end] === "#";
    moveTo(cut ? endOfLine(end) : end);
    yield { text, line: from, after: cut ? src.slice(end, at).trim().slice(1) : undefined };
  }
}

/** Every arrow in the documentation, but for `-x` and `--x`: see findCross. Two dashes draw a dotted line. */
const ARROWS = [
  // Both ways.
  ["<<-->>", "<<->>"],
  ["-->>", "->>", "-->", "->"],
  // The sender doesn't wait.
  ["--)", "-)"],
  // Half a head, at the end.
  ["--|\\", "-|\\", "--|/", "-|/", "--\\\\", "-\\\\", "--//", "-//"],
  // Half a head, at the start: these point at the name before them.
  ["/|--", "/|-", "\\|--", "\\|-", "//--", "//-", "\\\\--", "\\\\-"],
].flat();
// The longest first: `->>` isn't `->` and a name that starts with ">".
const ARROW = new RegExp(
  ARROWS.sort((a, b) => b.length - a.length)
    .map((arrow) => arrow.replace(/[\\|/()]/g, "\\$&"))
    .join("|"),
);

/**
 * `-x` and `--x` may be part of a name (`front-xray`), so the other arrows go first. Of several, it's the one with the
 * most space around it; when that says nothing, the line can't be read.
 */
function findCross(head: string): { 0: string; index: number } | undefined {
  let best: RegExpExecArray | undefined;
  let most = -1;
  for (const m of head.matchAll(/--?x/gi)) {
    const spaces = Number(/[\s)]/.test(head[m.index - 1])) + Number(/[\s(+]/.test(head[m.index + m[0].length]));
    if (spaces === most) best = undefined;
    else if (spaces > most) [best, most] = [m, spaces];
  }
  return best;
}

interface Step {
  from: string;
  to: string;
  /** Undefined without a `:`. Mermaid asks for one. */
  text?: string;
  dotted: boolean;
  both: boolean;
  /** `-)`: the sender doesn't wait. */
  open: boolean;
  /** What follows the arrow: `+` starts the receiver's activation, `-` ends the sender's. */
  mark: string;
  /** A half arrow with its head at the start points at the name before it. */
  reversed: boolean;
}

/** A name can't hold what the syntax needs, unless it's written as an entity (`#58;`). */
const isName = (s: string) =>
  !!s && !/[<>:,;\n]|@\{/.test(s.replace(entities, "").replace(/<br\s*\/?>/gi, "")) && !/--?x\s/i.test(s);

function readStep(s: string): Step | undefined {
  const colon = s.indexOf(":");
  const head = colon < 0 ? s : s.slice(0, colon);
  const m = ARROW.exec(head) ?? (colon < 0 ? undefined : findCross(head));
  if (!m) return;
  const arrow = m[0];
  let from = head.slice(0, m.index).trim();
  let to = head.slice(m.index + arrow.length).trim();
  // `()` is where the line meets a lifeline, and `+` or `-` starts or ends an activation.
  if (from.endsWith("()")) from = from.slice(0, -2).trim();
  const marks = /^(?:\(\)\s*)?([+-]?)\s*(?:\(\))?/.exec(to)!;
  to = to.slice(marks[0].length).trim();
  if (!isName(from) || !isName(to) || from.endsWith("-") || to.startsWith("-") || ARROW.test(to)) return;
  return {
    from,
    to,
    text: colon < 0 ? undefined : s.slice(colon + 1),
    dotted: arrow.includes("--"),
    both: arrow.startsWith("<<"),
    open: arrow.endsWith(")"),
    mark: marks[1],
    reversed: /^[/\\]/.test(arrow),
  };
}

/** Participant data is YAML in braces; only its type and alias mean something here. Undefined when it isn't a list. */
function readData(body: string): { type?: string; alias?: string } | undefined {
  const field =
    /[\s,]*(?:"([^"\n]*)"|'([^'\n]*)'|([\w-]+))\s*:[^\S\n]*(?:"((?:\\.|[^"\\])*)"|'([^']*)'|([^\s"',][^,\n]*))[^\S\n]*(?=[,\n]|$)/y;
  const data: { type?: string; alias?: string } = {};
  let at = 0;
  for (let m = field.exec(body); m; m = field.exec(body)) {
    const name = m[1] ?? m[2] ?? m[3];
    const value = (m[4]?.replace(/\\(.)/g, "$1") ?? m[5] ?? m[6]).trim();
    if (name === "type" || name === "alias") data[name] = value;
    at = field.lastIndex;
  }
  return /[^\s,]/.test(body.slice(at)) ? undefined : data;
}

const KEYWORD =
  /^(?:(participant|actor|create|destroy|activate|deactivate|autonumber|note|end|title|links|link|properties|details|acctitle|accdescr)(?=[\s:{]|$)|(box|loop|alt|else|opt|par_over|par|and|critical|option|break|rect)(?!\w))/i;
/** What continues a block, and the blocks it can be in. The other words of KEYWORD's second part start one. */
const CONTINUES: Record<string, string[]> = { else: ["alt"], and: ["par", "par_over"], option: ["critical"] };
const isArrow = new RegExp(`^(?:\\(\\))?\\s*(?:${ARROW.source}|--?x)`, "i");

/** Is there a step in what follows a keyword? Without spaces, `-x` is more likely a part of a name. */
function holdsStep(rest: string): boolean {
  const head = rest.slice(0, Math.max(0, rest.indexOf(":")));
  return ARROW.test(head) || /(?:^|\s)--?x\s/i.test(head);
}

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
  const blocks: { kind: string; st: Statement }[] = [];
  /** What can't be read: the first ones by name. */
  const unread = new Set<Statement>();
  const cutOff: Statement[] = [];
  let title: string | undefined;
  let description: string | undefined;
  const left = { shared: 0, own: 0, loops: 0, conditions: 0, parallel: 0, notes: 0, highlights: 0, boxes: 0 };
  const also = { activations: false, numbers: false, lifetimes: false, links: false };

  const cantRead = (st: Statement) => void unread.add(st);
  const participant = (name: string): PNode => {
    let n = nodes.get(name);
    if (!n) {
      if (nodes.size >= LIMITS.maxNodes)
        throw new MermaidError(t("mermaidImport.tooManyParticipants", { limit: LIMITS.maxNodes }));
      const lines = plainLines(name);
      n = { id: name, order: nodes.size, lines: lines.length ? lines : [idFor(name)], want: idFor(name) };
      nodes.set(name, n);
    }
    return n;
  };

  const declare = (st: Statement, rest: string, actor: boolean): boolean => {
    let name = rest;
    let label: string | undefined;
    let data: { type?: string; alias?: string } = {};
    const at = rest.indexOf("@{");
    if (at >= 0) {
      const close = dataEnd(rest, at);
      if (close < 0) return false;
      name = rest.slice(0, at);
      const end = rest.slice(close + 1).trim();
      if (end && !/^as(?:\s|$)/i.test(end)) return false;
      label = end.slice(2);
      const read = readData(rest.slice(at + 2, close));
      if (read) data = read;
      else if (isName(name.trim())) cantRead(st);
    } else {
      // Only a name without spaces takes an `as`, as in Mermaid.
      const as = /^\S+\s+as(?:\s|$)/i.exec(rest);
      if (as) {
        name = as[0].replace(/\s+as\s?$/i, "");
        label = rest.slice(as[0].length);
      }
    }
    name = name.trim();
    if (!isName(name) || ARROW.test(name)) return false;
    const n = participant(name);
    // `as` wins over the data's own alias, as in Mermaid. People quote a label, though Mermaid shows the quotes.
    const lines = plainLines((label?.trim() || data.alias || "").replace(/^"([^"]*)"$/, "$1"));
    if (lines.length) n.lines = lines;
    // `actor A` says less than a type said before, and a plain `participant A` says nothing.
    const type = data.type ?? (actor && (label || !n.shape) ? "actor" : undefined);
    if (!type) return true;
    n.shape = type === "database" ? "cylinder" : type === "queue" ? "asym" : undefined;
    n.fallback = type === "actor" ? "client.user" : undefined;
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
    if (joined && !step.both && (step.dotted || (step.mark === "-" && !out.length))) {
      left.shared++;
      // Something answers, so the one that asked was waiting. That settles it: what comes next can't change it.
      if (!out.length)
        for (const c of back)
          if (c.assumed) {
            c.edge.kind = c.kind = "sync";
            c.assumed = false;
          }
      return;
    }
    const kind = step.open || (step.dotted && !step.both) ? "async" : "sync";
    const label = plain(step.text ?? "", MAX_LABEL) || undefined;
    let shares = [...out, ...(step.both ? back : [])].find((c) => c.kind === kind || c.assumed);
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
  const keyword = (word: string, st: Statement): boolean => {
    const rest = st.text.slice(word.length).trim();
    switch (word) {
      case "participant":
      case "actor":
        return declare(st, rest, word === "actor");
      case "create": {
        const m = /^(participant|actor)\s+/i.exec(rest);
        if (!m || !declare(st, rest.slice(m[0].length), m[1].toLowerCase() === "actor")) return false;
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
        if (!over || over.length > 2 || !over.every((name) => isName(name) && !ARROW.test(name))) return false;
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
        // Mermaid would take the whole step for the title. Else the last one counts, as it does there.
        if (holdsStep(rest)) cantRead(st);
        else title = plain(st.text.slice(word.length).replace(/^:/, "")) || title;
        return true;
      case "acctitle":
      case "accdescr":
        // `accDescr Service ->> DB: save` is a step in Mermaid too.
        if (!/^[:{]/.test(rest)) return false;
        if (word === "acctitle") return true;
        description = plain(rest.replace(/^[:{]/, "").replace(/\}$/, "")) || description;
        return true;
      case "else":
      case "and":
      case "option":
        return CONTINUES[word].includes(blocks.at(-1)?.kind ?? "");
      case "end":
        return !rest && !!blocks.pop();
    }
    blocks.push({ kind: word, st });
    if (word === "loop") left.loops++;
    else if (word === "box") left.boxes++;
    else if (word === "rect") left.highlights++;
    else if (word.startsWith("par")) left.parallel++;
    else left.conditions++;
    return true;
  };

  const all = [
    ...statements(withoutDirectives(src).replace(/sequenceDiagram/i, " ".repeat("sequenceDiagram".length))),
  ].map((st) => {
    const m = KEYWORD.exec(st.text);
    const word = (m?.[1] ?? m?.[2])?.toLowerCase();
    const rest = m ? st.text.slice(m[0].length) : "";
    return {
      st,
      word,
      /** `Loop ->> A: x`: the word may be a participant's name. */
      name:
        !!word &&
        (isArrow.test(rest.trim()) || (!!m?.[2] && /^\S/.test(rest))) &&
        readStep(st.text)?.text !== undefined,
      starts: !!m?.[2] && !(word! in CONTINUES),
      ends: word === "end" && !rest,
    };
  });
  // Mermaid takes `Loop ->> A: x` for a loop when there's an `end` for it. Without one, it's a step.
  const areBlocks = all.filter((s) => s.starts).length === all.filter((s) => s.ends).length;

  for (const { st, word, name, starts } of all) {
    const continues = !!word && !!CONTINUES[word]?.includes(blocks.at(-1)?.kind ?? "");
    const block = starts || continues;
    if (word && (block ? !name || continues || areBlocks : !name || word === "title") && keyword(word, st)) {
      // A step that Mermaid draws as the label of a block.
      if (block && (name || holdsStep(st.text.slice(word.length)))) cantRead(st);
      if (st.after && /^(?:participant|actor|create|title)$/.test(word)) cutOff.push(st);
    } else {
      // `Actor Service -) Queue` declares a participant with that name in Mermaid, and a note isn't anyone's name.
      const whole = /^(?:participant|actor|create)$/.test(word ?? "") && !name;
      const step =
        st.text.startsWith("%") || (whole && !st.text.includes(":")) || /^note\s+(?:over|left|right)\s/i.test(st.text)
          ? undefined
          : readStep(st.text);
      if (step) {
        call(step);
        if (st.after) cutOff.push(st);
      } else cantRead(st);
    }
  }
  // A block without its `end`: the text may have been cut off.
  for (const { st } of blocks) cantRead(st);

  const lineOf = (line: number, text: string) =>
    t("mermaidImport.line", { line: String(line), text: clean(text.slice(0, 200), 40) });
  const lines = [...unread].slice(0, NAMED).map(({ text, line }) => lineOf(line, text));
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
    cutOff.length
      ? t("mermaidImport.afterHash", {
          count: cutOff.length,
          sign: "#",
          first: lineOf(cutOff[0].line, `#${cutOff[0].after}`),
        })
      : "",
  ].filter(Boolean);
  const more = unread.size - lines.length;
  const said = [
    unread.size
      ? t("mermaidImport.unread", {
          count: unread.size,
          lines: formatList(more ? [...lines, t("mermaidImport.more", { count: more })] : lines),
        })
      : "",
    things.length ? t("mermaidImport.leftOut", { things: formatList(things) }) : "",
  ];
  return { nodes, edges, title, description, said: said.filter(Boolean).join(" ") };
}
