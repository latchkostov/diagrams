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

/** Does this text look like a Mermaid flowchart? */
export function looksLikeMermaid(text: string): boolean {
  const body = text.replace(/^\uFEFF/, "").replace(/^\s*---\r?\n[\s\S]*?\r?\n---\s*\r?\n/, "");
  const first = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("%%"));
  return !!first && /^(flowchart|graph)\b/i.test(first);
}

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
