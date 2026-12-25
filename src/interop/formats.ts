import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import { LIMITS, tooLargeMessage } from "./native";
import { parseOpenedNative } from "./openNative";
import type { ImportGraph, ImportReport } from "./infra/graph";
import { looksLikeDrawio, looksLikeMermaid, sniffInfra } from "./sniff";
import { loadOnce } from "../lib/lazyLoad";

// One entry point for "here is some text (and maybe a file name): what is it, and what diagram
// does it hold?" Used by Open file, drag-and-drop, paste and Google Drive. The draw.io and Mermaid
// converters load when a file needs them (or when the File menu opens: preloadFormats), and so do the
// infrastructure importers (docker-compose, Kubernetes, AsyncAPI, Terraform) with their YAML reader.

const drawioReader = loadOnce(() => import("./drawio/import"));
const mermaidReader = loadOnce(() => import("./mermaid/import"));
const infraReader = loadOnce(() => import("./infra/pipeline"));
const tracesReader = loadOnce(() => import("./traces/import"));
export const drawioWriter = loadOnce(() => import("./drawio/write"));
export const mermaidWriter = loadOnce(() => import("./mermaid/write"));

/** Warms the converters, so an import or export that follows doesn't wait for them. */
export function preloadFormats() {
  for (const load of [drawioReader, mermaidReader, drawioWriter, mermaidWriter, infraReader])
    void load().catch(() => {});
}

export type FormatId = "native" | "drawio" | "mermaid" | "compose" | "asyncapi" | "kubernetes" | "terraform" | "traces";

export const FORMAT_LABEL: Record<FormatId, string> = {
  get native() {
    return t("fileType.native");
  },
  get drawio() {
    return t("fileType.drawioDiagram");
  },
  get mermaid() {
    return t("fileType.mermaidFlowchart");
  },
  get compose() {
    return t("fileType.dockercomposeFile");
  },
  get asyncapi() {
    return t("fileType.asyncAPIDocument");
  },
  get kubernetes() {
    return t("fileType.kubernetesManifests");
  },
  get terraform() {
    return t("fileType.terraformPlanOrState");
  },
  get traces() {
    return t("fileType.traces");
  },
};

/** File-picker accept list. */
export const OPEN_ACCEPT =
  ".json,.jsonl,.ndjson,.diagram.json,.drawio,.xml,.mmd,.mermaid,.svg,.yaml,.yml,.env,.tf,.csv,.tsv,application/json,application/xml,text/xml,text/plain,application/yaml,text/yaml";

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
  if (looksLikeMermaid(head)) return "mermaid";
  if (/\.(drawio|xml)$/.test(name) && head.startsWith("<")) return "drawio";
  if (/\.(mmd|mermaid)$/.test(name)) return "mermaid";
  if (/\.json$/.test(name)) return "native";
  return undefined;
}

/** "My Pipeline.drawio" -> "My Pipeline". */
export function titleFromFileName(name: string): string {
  const base = name
    .replace(/^.*[\\/]/, "")
    .replace(/(\.diagram)?\.(json|drawio|xml|mmd|mermaid|svg)$/i, "")
    .replace(/\.drawio$/i, "");
  return base.replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim() || "Imported diagram";
}

export type ImportOutcome =
  /** `report`: an infrastructure import's Import report, kept in memory (never in the file). */
  | {
      ok: true;
      format: FormatId;
      diagram: DiagramFile;
      warnings: string[];
      report?: ImportReport;
      /**
       * Terraform's **Draw everything**: the same import with every resource as a node, already read, as data
       * (names and connections, never the source text), drawn by the Import report.
       */
      replay?: ImportGraph;
    }
  /** A draw.io file with several pages: the caller asks which one, then calls `pick`. */
  | { ok: "pages"; format: "drawio"; pages: { name: string; index: number }[]; pick: (index: number) => ImportOutcome }
  | { ok: false; error: string };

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
    if (format === "mermaid") {
      const reader = await mermaidReader();
      readerErrors = [reader.MermaidError];
      return reader.mermaidOutcome(text, fallbackTitle);
    }
    if (format === "traces") {
      const reader = await tracesReader();
      readerErrors = [(await infraReader()).ImportError];
      return reader.importTraces([{ name: fileName || t("fileToast.pastedText"), text }]);
    }
    if (format === "compose" || format === "asyncapi" || format === "kubernetes" || format === "terraform" || later) {
      const reader = await infraReader();
      readerErrors = [reader.ImportError];
      return reader.importInfra(text, fileName, later, format);
    }
  } catch (err) {
    if (readerErrors.some((type) => err instanceof type)) return { ok: false, error: (err as Error).message };
    return unexpected(err);
  }
  return {
    ok: false,
    error:
      "That doesn't look like a diagram we can read. Supported: Live Diagrams files (.diagram.json), draw.io (.drawio / .xml), Mermaid flowcharts (.mmd), docker-compose files, Kubernetes manifests, AsyncAPI documents, Terraform plans (terraform show -json) and exported traces (OpenTelemetry, Jaeger, Tempo or Zipkin JSON).",
  };
}

/** An error no reader meant to show: a mistake of ours, or a file odder than any we've seen. */
const unexpected = (err: unknown): ImportOutcome => ({
  ok: false,
  error: `Something went wrong reading it: ${err instanceof Error ? err.message : String(err)}`,
});

export interface ImportFile {
  name: string;
  text: string;
}

/**
 * Several files at once (Open… or a drop): grouped by format, and the largest group imports. A compose file
 * with its overrides is one diagram. One file is plain importText.
 */
export async function importFiles(files: readonly ImportFile[]): Promise<ImportOutcome> {
  if (files.length < 2) return importText(files[0]?.text ?? "", files[0]?.name);
  const reader = await infraReader();
  try {
    return await reader.importMany(files, detectFormat, importText);
  } catch (err) {
    return unexpected(err);
  }
}
