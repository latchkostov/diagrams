import { t } from "../i18n";
import { LIMITS, tooLargeMessage } from "./native";
import { parseOpenedNative } from "./openNative";
import { isMermaidPage, looksLikeDrawio, looksLikeMermaid, mermaidBlocks, sniffInfra } from "./sniff";
import { withCatalogs } from "../i18n/surfaces";
import { loadOnce } from "../lib/lazyLoad";
import { unexpected, type FormatId, type ImportFile, type ImportOutcome } from "./formats";

// Recognises a format and reads it: the download behind importText and importFiles in formats.ts. The draw.io and
// Mermaid converters load when a file needs them (or when the File menu opens: preloadReaders), and so do the
// infrastructure importers (docker-compose, Kubernetes, AsyncAPI, Terraform) with their YAML reader.

const drawioReader = loadOnce(() => withCatalogs(["imports"], import("./drawio/import")));
const mermaidReader = loadOnce(() => withCatalogs(["mermaid"], import("./mermaid/import")));
const infraReader = loadOnce(() => withCatalogs(["imports"], import("./infra/pipeline")));
const tracesReader = loadOnce(() => withCatalogs(["imports"], import("./traces/import")));

/** Warms the readers a file may need. */
export function preloadReaders() {
  for (const load of [drawioReader, mermaidReader, infraReader]) void load().catch(() => {});
}

export function detectFormat(text: string, fileName = ""): FormatId | undefined {
  const name = fileName.toLowerCase();
  const head = text.replace(/^\uFEFF/, "").trimStart();
  const infra = sniffInfra(head);
  if (
    infra === "traces" ||
    infra === "compose" ||
    infra === "asyncapi" ||
    infra === "kubernetes" ||
    infra === "terraform"
  )
    return infra;
  if (head.startsWith("{")) return infra ? undefined : "native";
  if (looksLikeDrawio(head)) return "drawio";
  if (looksLikeMermaid(head, true) || mermaidBlocks(head).length) return "mermaid";
  if (/\.(drawio|xml)$/.test(name) && head.startsWith("<")) return "drawio";
  if (/\.(mmd|mermaid)$/.test(name)) return "mermaid";
  if (/\.json$/.test(name)) return "native";
  return undefined;
}

/** "My Pipeline.drawio" -> "My Pipeline". */
export function titleFromFileName(name: string): string {
  const base = name
    .replace(/^.*[\\/]/, "")
    .replace(/(\.diagram)?\.(json|drawio|xml|mmd|mermaid|svg|md|markdown)$/i, "")
    .replace(/\.drawio$/i, "");
  return base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim() || "Imported diagram";
}

/** Parses text in any supported format. Never throws. */
export async function importText(text: string, fileName = ""): Promise<ImportOutcome> {
  if (!text.trim()) return { ok: false, error: "There's nothing to import: the text is empty." };
  if (text.length > LIMITS.maxTextChars)
    return {
      ok: false,
      error:
        sniffInfra(text.slice(0, 65_536)) === "traces"
          ? t("fileToast.tracesTooLargeWhy", { limit: LIMITS.maxTextChars / 1_000_000 })
          : tooLargeMessage(text.length),
    };
  const format = detectFormat(text, fileName);
  /** Recognised, but not imported (a Helm template, Terraform source): the infrastructure reader says what to do. */
  const later = format ? undefined : (sniffInfra(text) ?? (/\.tf$/i.test(fileName) ? "hcl" : undefined));
  const fallbackTitle = fileName ? titleFromFileName(fileName) : "Imported diagram";
  /** The loaded reader's own error type: its message is meant for the user. */
  let readerErrors: (new (message?: string) => Error)[] = [];
  const fromMermaid = async () => {
    const reader = await mermaidReader();
    readerErrors = [reader.MermaidError];
    return reader.mermaidOutcome(text, fallbackTitle);
  };
  try {
    if (format === "native") {
      const r = await parseOpenedNative(text);
      return r.ok ? { ok: true, format, diagram: r.diagram, warnings: r.warnings } : { ok: false, error: r.error };
    }
    if (format === "drawio") {
      const reader = await drawioReader();
      readerErrors = [reader.DrawioError];
      const doc = await reader.readDrawio(text);
      if (doc.pages.length > 1) {
        return {
          ok: "pages",
          format,
          pages: doc.pages.map((p, index) => ({ name: p.name, index })),
          pick: (index) => reader.drawioOutcome(doc, index, fallbackTitle),
        };
      }
      return reader.drawioOutcome(doc, 0, fallbackTitle);
    }
    if (format === "mermaid") return await fromMermaid();
    if (format === "traces") {
      const reader = await tracesReader();
      readerErrors = [(await infraReader()).ImportError];
      return reader.importTraces([{ name: fileName || t("fileToast.pastedText"), text }]);
    }
    if (format === "compose" || format === "asyncapi" || format === "kubernetes" || format === "terraform" || later) {
      const reader = await infraReader();
      readerErrors = [reader.ImportError];
      try {
        const outcome = reader.importInfra(text, fileName, later, format);
        if (outcome.ok || !isMermaidPage(text, fileName)) return outcome;
      } catch (err) {
        if (!(err instanceof reader.ImportError) || !isMermaidPage(text, fileName)) throw err;
      }
      // Not YAML after all: a page of Markdown that shows some (a compose file, a manifest) beside its diagram.
      return await fromMermaid();
    }
  } catch (err) {
    if (readerErrors.some((type) => err instanceof type)) return { ok: false, error: (err as Error).message };
    return unexpected(err);
  }
  return {
    ok: false,
    error:
      "That doesn't look like a diagram we can read. Supported: Live Diagrams files (.diagram.json), draw.io (.drawio / .xml), Mermaid flowcharts and sequence diagrams (.mmd, or inside Markdown), docker-compose files, Kubernetes manifests, AsyncAPI documents, Terraform plans (terraform show -json) and exported traces (OpenTelemetry, Jaeger, Tempo or Zipkin JSON).",
  };
}

/** Several files at once; see formats.ts. */
export async function importFiles(files: readonly ImportFile[]): Promise<ImportOutcome> {
  if (files.length < 2) return importText(files[0]?.text ?? "", files[0]?.name);
  const reader = await infraReader();
  try {
    return await reader.importMany(files, detectFormat, importText);
  } catch (err) {
    return unexpected(err);
  }
}
