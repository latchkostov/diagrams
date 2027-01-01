// Quick format sniffs, apart from the readers: recognising a file doesn't load its importer.

/** Does this text look like draw.io / mxGraph XML? */
export function looksLikeDrawio(text: string): boolean {
  const head = text.slice(0, 4000).trimStart();
  let at = 0;
  const skipSpace = () => {
    while (at < head.length && /\s/.test(head[at])) at++;
  };
  if (head.startsWith("<?xml")) {
    const end = head.indexOf(">", 5);
    if (end === -1) return false;
    at = end + 1;
    skipSpace();
  }
  while (head.startsWith("<!--", at)) {
    const end = head.indexOf("-->", at + 4);
    if (end === -1) return false;
    at = end + 3;
    skipSpace();
  }
  const root = /^<(mxfile|mxGraphModel|svg)\b/.exec(head.slice(at))?.[1];
  return root === "svg" ? /content="[^"]*(mxfile|mxGraphModel)/.test(text.slice(0, 200000)) : root !== undefined;
}

/**
 * Where a Mermaid diagram's first word is, after what may stand before it: front matter (`front`, without its `---`
 * lines), `%%{init: …}%%` directives (also over several lines), comments and blank lines. Linear in the text.
 */
export function mermaidStart(text: string): { at: number; front?: string } {
  let at = text.startsWith("\uFEFF") ? 1 : 0;
  let front: string | undefined;
  const skipSpace = () => {
    while (at < text.length && /\s/.test(text[at])) at++;
  };
  const skipLine = () => {
    const end = text.indexOf("\n", at);
    at = end < 0 ? text.length : end + 1;
  };
  skipSpace();
  const open = /---[ \t]*\r?\n/y;
  open.lastIndex = at;
  if (open.test(text)) {
    // From the line break that ends the opening line, so an empty block closes too.
    const close = /\n[ \t]*---[ \t]*(?=\r?\n|$)/g;
    close.lastIndex = open.lastIndex - 1;
    const end = close.exec(text);
    if (end) {
      front = text.slice(open.lastIndex, end.index);
      at = close.lastIndex;
    }
  }
  // Once no directive closes, none after it does: looking again at every line would take forever.
  let closes = true;
  for (;;) {
    skipSpace();
    if (!text.startsWith("%%", at)) return { at, front };
    const end = closes && text.startsWith("%%{", at) ? text.indexOf("}%%", at) : -1;
    if (text.startsWith("%%{", at) && end < 0) closes = false;
    if (end < 0) skipLine();
    else at = end + 3;
  }
}

/**
 * Does this text look like a Mermaid diagram we can read: a flowchart or a sequence diagram? Its first line says so.
 * "Graph databases are…" does not, unless `loose`: it's worth a message about how a diagram starts.
 */
export function looksLikeMermaid(text: string, loose = false): boolean {
  const { at } = mermaidStart(text);
  const first = text.slice(at, at + 200);
  return loose
    ? /^(?:flowchart|graph|sequenceDiagram)\b/i.test(first)
    : /^(?:(?:flowchart|graph)(?:[ \t]+(?:TB|TD|BT|RL|LR))?|sequenceDiagram)[ \t]*(?:[\r\n;#]|%%|$)/i.test(first);
}

const FENCE = /^([ \t]*)(`{3,}|~{3,}|:{3,})[ \t]*(.*)$/;

/**
 * The Mermaid diagrams inside Markdown: blocks fenced with ``` or ~~~ (or Azure DevOps' :::) that are marked mermaid, or
 * marked nothing and hold a diagram we can read. `line` is the line of the text that the diagram starts on.
 */
export function mermaidBlocks(text: string): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  text = text.replace(/^\uFEFF/, "");
  // Most text has no fence at all: this runs at every key press in Paste text.
  if (!/^[ \t]*(?:```|~~~|:::)/m.test(text)) return out;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE.exec(lines[i]);
    if (!open) continue;
    const [, indent, fence, info] = open;
    const marked = /^\{?\.?(?:mermaid|mmd)\b/i.test(info);
    // ":::" starts a note in other Markdown, and what's in it counts. "```a```" is code inside a line.
    if (fence[0] === ":" ? !marked : fence[0] === "`" && info.includes("`")) continue;
    const body: string[] = [];
    const first = i + 1;
    for (i++; i < lines.length; i++) {
      const end = lines[i].trim();
      if (end.length >= fence.length && end.startsWith(fence) && !end.replaceAll(fence[0], "")) break;
      // A block in a list is indented as a whole.
      body.push(lines[i].startsWith(indent) ? lines[i].slice(indent.length) : lines[i]);
    }
    const block = body.join("\n");
    if (marked || (!info.trim() && looksLikeMermaid(block))) out.push({ text: block, line: first + 1 });
  }
  return out;
}

/** A page of Markdown with a diagram, and not YAML that has one in its text: by its name, or a fence that isn't indented. */
export const isMermaidPage = (text: string, fileName: string): boolean =>
  (/\.(?:md|markdown)$/i.test(fileName) || /^\uFEFF?(?:```|~~~|:::)/m.test(text)) && mermaidBlocks(text).length > 0;

/** Zipkin: a list of spans, each with an id beside its trace's. A log line has a traceId, but not both as hex. */
const looksLikeZipkin = (text: string): boolean =>
  /^\s*\[/.test(text) && /"traceId"\s*:\s*"[0-9a-f]{1,32}"/i.test(text) && /"id"\s*:\s*"[0-9a-f]{1,16}"/i.test(text);

/**
 * Exported traces: OpenTelemetry (its metrics and logs too, which may share the file), Tempo and Jaeger. Over the whole
 * text, in linear scans: Jaeger may list thousands of processes before the first span.
 */
const looksLikeTraces = (text: string): boolean =>
  /"resource(?:Spans|Metrics|Logs)"\s*:\s*\[/.test(text) ||
  (/"batches"\s*:\s*\[/.test(text) && /"(?:scopeSpans|instrumentationLibrarySpans)"\s*:\s*\[/.test(text)) ||
  (/"traceID"\s*:/.test(text) && /"spans"\s*:\s*\[/.test(text) && /"(?:spanID|processes)"\s*:/.test(text));

/**
 * Infrastructure and spec files (docs/research/imports.md): cheap checks, so recognising one never
 * loads the YAML reader.
 */
export type InfraSniff = "helm" | "asyncapi" | "kubernetes" | "compose" | "terraform" | "traces" | "hcl";

export function sniffInfra(text: string): InfraSniff | undefined {
  const head = text.slice(0, 4000);
  // JSON first: a diagram file (or anything else in JSON) that mentions Helm or AsyncAPI in its text stays itself.
  if (/^\s*[[{]/.test(head)) {
    if (/"format"\s*:\s*"diagrams\//.test(head)) return undefined;
    if (/^\s*\{\s*"asyncapi"\s*:\s*"[23]\./.test(head)) return "asyncapi";
    // Terraform and Kubernetes JSON: their keys in any order, anywhere in the text (linear scans). A plan that
    // manages Kubernetes objects mentions apiVersion and kind too; its root_module says it's Terraform.
    const tf = /"terraform_version"\s*:\s*"/.test(text) && /"(?:format_version|lineage)"\s*:/.test(text);
    // Zipkin's spans are a list, which no manifest is; one of their tags may well be called apiVersion.
    const zipkin = looksLikeZipkin(text);
    const k8s = !zipkin && /"apiVersion"\s*:\s*"/.test(text) && /"kind"\s*:\s*"/.test(text);
    if (tf && (!k8s || /"(?:root_module|lineage)"\s*:/.test(text))) return "terraform";
    return k8s ? "kubernetes" : zipkin || looksLikeTraces(text) ? "traces" : undefined;
  }
  if (/^asyncapi:\s*['"]?[23]\./m.test(head)) return "asyncapi";
  if (/^apiVersion:/m.test(head) && /^kind:/m.test(head))
    // Only a Kubernetes manifest can be a Helm template.
    return /\{\{-?\s*(\.Values|\.Release|\.Chart|include ")/.test(head) ? "helm" : "kubernetes";
  if (/^services:/m.test(head)) return "compose";
  // A binary plan file (a zip) or Terraform source: recognised, to say what to run instead.
  if (
    head.startsWith("PK\u0003\u0004") ||
    /^(?:(?:resource|data|module|provider|variable|output)(?: +"[\w-]+")+|terraform|locals) *\{/m.test(head)
  )
    return "hcl";
  return undefined;
}
