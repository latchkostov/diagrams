import { t } from "../i18n";
import { beginObservedWork, observationPorts, type ObservationSource } from "../lib/observations";
import { currentObservationSource } from "../palette/observationSource";
// Local files: the File System Access API where available (Chrome / Edge: real "Save" back to the
// same file, which also works inside a Google Drive for desktop or OneDrive synced folder), with
// download + <input type=file> fallbacks for Firefox and Safari.

interface PickerType {
  description: string;
  accept: Record<string, string[]>;
}
interface FsHandle {
  kind: "file";
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Blob | string): Promise<void>;
    close(): Promise<void>;
    abort?(): Promise<void>;
  }>;
  queryPermission?(o: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission?(o: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}
type FsWindow = Window & {
  showOpenFilePicker?: (o: {
    types?: PickerType[];
    excludeAcceptAllOption?: boolean;
    multiple?: boolean;
    id?: string;
  }) => Promise<FsHandle[]>;
  showSaveFilePicker?: (o: { suggestedName?: string; types?: PickerType[]; id?: string }) => Promise<FsHandle>;
};

export type FileHandle = FsHandle;

/** Capture before awaiting a writer. Only explicit sandbox cancellation prevents its late download. */
export function createFileWriter() {
  const source = currentObservationSource();
  const work = beginObservedWork(source);
  const check = () => {
    work.signal.throwIfAborted();
  };
  return {
    ...work,
    check,
    source,
    blob(blob: Blob, name: string) {
      check();
      downloadBlob(blob, name, source);
    },
    text(text: string, name: string, mime: string) {
      check();
      downloadBlob(new Blob([text], { type: mime }), name, source);
    },
  };
}

const w = () => window as FsWindow;

/** True when we can open and save real files (not in cross-origin iframes, where the API is blocked). */
export function fsAccessSupported(): boolean {
  try {
    return (
      typeof w().showOpenFilePicker === "function" &&
      typeof w().showSaveFilePicker === "function" &&
      window.self === window.top
    );
  } catch {
    return false;
  }
}

export const NATIVE_TYPE: PickerType = {
  get description() {
    return t("fileType.native");
  },
  accept: { "application/json": [".json"] },
};
const OPEN_TYPES: PickerType[] = [
  {
    get description() {
      return t("fileType.open");
    },
    accept: {
      "application/json": [".json", ".jsonl", ".ndjson"],
      "application/xml": [".drawio", ".xml", ".svg"],
      "text/plain": [".mmd", ".mermaid", ".env", ".tf"],
      "text/markdown": [".md", ".markdown"],
      "text/csv": [".csv", ".tsv"],
      "application/yaml": [".yaml", ".yml"],
    },
  },
];

const isAbort = (err: unknown) =>
  err instanceof DOMException && (err.name === "AbortError" || err.name === "NotAllowedError");

/** Opens files with the system picker (one, or several with `multiple`). Undefined if the user cancelled. */
export async function openWithPicker(multiple = false): Promise<{ file: File; handle: FileHandle }[] | undefined> {
  try {
    const handles = await w().showOpenFilePicker!({ types: OPEN_TYPES, id: "diagrams", multiple });
    return Promise.all(handles.map(async (handle) => ({ file: await handle.getFile(), handle })));
  } catch (err) {
    if (isAbort(err)) return undefined;
    throw err;
  }
}

export async function writeStream(
  handle: FileHandle,
  text: string,
  writer: ReturnType<typeof createFileWriter>,
  out?: Awaited<ReturnType<FileHandle["createWritable"]>>,
): Promise<void> {
  writer.check();
  const stream = out ?? (await handle.createWritable());
  try {
    writer.check();
    await stream.write(text);
    writer.check();
    await stream.close();
    writer.check();
    if (writer.source)
      observationPorts.exports.publish({ ...writer.source, format: "native", bytes: new Blob([text]).size });
  } catch (error) {
    await stream.abort?.().catch(() => {});
    throw error;
  }
}

/** Asks where to save, writes the text, returns the handle. Undefined if cancelled. */
export async function saveWithPicker(
  text: string,
  suggestedName: string,
  type: PickerType = NATIVE_TYPE,
): Promise<FileHandle | undefined> {
  const writer = createFileWriter();
  try {
    let handle: FileHandle;
    try {
      handle = await w().showSaveFilePicker!({ suggestedName, types: [type], id: "diagrams" });
    } catch (err) {
      if (isAbort(err)) return undefined;
      throw err;
    }
    await writeStream(handle, text, writer);
    return handle;
  } finally {
    writer.finish();
  }
}

export function downloadBlob(
  blob: Blob,
  name: string,
  /** null: not one of the exports a tutorial waits for (the review report). */
  source: ObservationSource | null | undefined = currentObservationSource(),
): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (source)
    observationPorts.exports.publish({
      ...source,
      format: name.endsWith(".diagram.json") ? "native" : exportFormat(name),
      bytes: blob.size,
    });
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

function exportFormat(name: string): import("../lib/observations").ExportFormat {
  const extension = name.split(".").at(-1);
  switch (extension) {
    case "png":
    case "svg":
    case "drawio":
    case "html":
      return extension;
    case "mmd":
    case "mermaid":
      return "mermaid";
    case "webm":
    case "mp4":
      return "video";
    default:
      return "other";
  }
}

export const downloadText = (text: string, name: string, mime: string) =>
  downloadBlob(new Blob([text], { type: mime }), name);

/**
 * A data: URL's bytes as a Blob, decoded here rather than with fetch(), which the Content-Security-Policy's
 * connect-src (this site and the storage providers only) doesn't allow for data: URLs.
 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const m = /^data:([^,]*?)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error("Not a data: URL.");
  const [, type, base64, payload] = m;
  if (!base64) return new Blob([decodeURIComponent(payload)], { type: type || "text/plain" });
  const bin = atob(payload);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function downloadDataUrl(dataUrl: string, name: string): Promise<void> {
  downloadBlob(dataUrlToBlob(dataUrl), name);
}

/** "Kafka order pipeline" -> "kafka-order-pipeline". */
export const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "") || "diagram";
