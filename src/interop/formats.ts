import { t } from "../i18n";
import type { DiagramFile } from "../model/types";
import type { ImportGraph, ImportReport } from "./infra/graph";
import { loadOnce } from "../lib/lazyLoad";
import { parseOpenedNative } from "./openNative";

// One entry point for "here is some text (and maybe a file name): what is it, and what diagram
// does it hold?" Used by Open file, drag-and-drop, paste and Google Drive. What recognises a format and reads it
// (importText.ts) is a download of its own: it comes with the dialogs, once the app is idle, or with the first import.
// It loads the converters a file needs. Opening the File menu warms them (preloadFormats).

const importer = loadOnce(() => import("./importText"));
export const drawioWriter = loadOnce(() => import("./drawio/write"));
export const mermaidWriter = loadOnce(() => import("./mermaid/write"));

/** Warms the converters, so an import or export that follows doesn't wait for them. */
export function preloadFormats() {
  for (const load of [drawioWriter, mermaidWriter, () => importer().then((m) => m.preloadReaders())])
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
  // A flowchart or a sequence diagram. The name is the same in every language.
  mermaid: "Mermaid",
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
  ".json,.jsonl,.ndjson,.diagram.json,.drawio,.xml,.mmd,.mermaid,.md,.markdown,.svg,.yaml,.yml,.env,.tf,.csv,.tsv,application/json,application/xml,text/xml,text/plain,application/yaml,text/yaml";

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
      /** Exported traces: all that was measured, to bring an open diagram up to date (src/tracesUpdate). In memory only. */
      traces?: ImportGraph;
    }
  /** A draw.io file with several pages: the caller asks which one, then calls `pick`. */
  | { ok: "pages"; format: "drawio"; pages: { name: string; index: number }[]; pick: (index: number) => ImportOutcome }
  | { ok: false; error: string };

/** An error no reader meant to show: a mistake of ours, or a file odder than any we've seen. */
export const unexpected = (err: unknown): ImportOutcome => ({
  ok: false,
  error: `Something went wrong reading it: ${err instanceof Error ? err.message : String(err)}`,
});

export interface ImportFile {
  name: string;
  text: string;
}

/**
 * What recognises a file couldn't be downloaded. What reads our own files came with the app, so one of those opens all
 * the same (or says what is wrong with it); of another, all there is to say is why it can't be read now.
 */
async function withoutImporter(text: string): Promise<ImportOutcome> {
  const failed: ImportOutcome = { ok: false, error: t("ai.loadFailed") };
  if (!/^\s*\{/.test(text.replace("\uFEFF", ""))) return failed;
  // Placing components without a position takes a download of its own.
  const read = await parseOpenedNative(text).catch(() => failed);
  if (read.ok) return { ...read, format: "native" };
  return /"format"\s*:\s*"diagrams\//.test(text.slice(0, 4000)) ? read : failed;
}

/** Parses text in any supported format. Never throws. */
export async function importText(text: string, fileName?: string): Promise<ImportOutcome> {
  const read = await importer().catch(() => undefined);
  try {
    return await (read ? read.importText(text, fileName) : withoutImporter(text));
  } catch (err) {
    return unexpected(err);
  }
}

/**
 * Several files at once (Open… or a drop): grouped by format, and the largest group imports. A compose file
 * with its overrides is one diagram. One file is plain importText. Never throws.
 */
export async function importFiles(files: readonly ImportFile[]): Promise<ImportOutcome> {
  if (files.length === 1) return importText(files[0].text, files[0].name);
  const read = await importer().catch(() => undefined);
  try {
    return read ? await read.importFiles(files) : { ok: false, error: t("ai.loadFailed") };
  } catch (err) {
    return unexpected(err);
  }
}
