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

/** Raised when a remembered file handle can no longer be written to (permission denied or stale/missing file). */
export class FileHandleError extends Error {
  constructor(
    message: string,
    readonly reason: "denied" | "stale",
    cause?: unknown,
  ) {
    super(message, { cause });
  }
}

const handleErr = (reason: "denied" | "stale", name: string, cause?: unknown) =>
  new FileHandleError(t("fileDialog.permissionToSaveValue0WasntGranted", { value0: name }), reason, cause);

function classifyHandleError(err: unknown, name: string): FileHandleError | undefined {
  if (err instanceof FileHandleError) return err;
  if (err instanceof TypeError) return handleErr("stale", name, err);
  if (err instanceof DOMException) {
    if (/^(?:NotFound|InvalidState|TypeMismatch)Error$/.test(err.name)) return handleErr("stale", name, err);
    if (/^(?:NotAllowed|Security|Abort|NoModificationAllowed)Error$/.test(err.name))
      return handleErr("denied", name, err);
  }
  return undefined;
}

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
      "application/json": [".json"],
      "application/xml": [".drawio", ".xml", ".svg"],
      "text/plain": [".mmd", ".mermaid", ".env", ".tf"],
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
    writer.check();
    await writeHandle(handle, text, writer);
    return handle;
  } finally {
    writer.finish();
  }
}

/** Writes to a handle we already have (asks for permission again after a reload of the tab, from a user gesture). */
export async function writeHandle(
  handle: FileHandle,
  text: string,
  captured?: ReturnType<typeof createFileWriter>,
): Promise<void> {
  const writer = captured ?? createFileWriter();
  try {
    writer.check();
    const name = typeof handle?.name === "string" ? handle.name : "diagram.json";
    let out: Awaited<ReturnType<FileHandle["createWritable"]>>;
    try {
      if (!handle || typeof handle.createWritable !== "function") throw handleErr("stale", name);
      if (typeof handle.queryPermission === "function") {
        let state = await handle.queryPermission({ mode: "readwrite" });
        if (state !== "granted") {
          if (typeof handle.requestPermission === "function")
            state = await handle.requestPermission({ mode: "readwrite" });
          if (state !== "granted") throw handleErr("denied", name);
        }
      }
      writer.check();
      out = await handle.createWritable();
    } catch (err) {
      throw classifyHandleError(err, name) ?? err;
    }
    try {
      writer.check();
      await out.write(text);
      writer.check();
      await out.close();
      writer.check();
      if (writer.source)
        observationPorts.exports.publish({ ...writer.source, format: "native", bytes: new Blob([text]).size });
    } catch (error) {
      await out.abort?.().catch(() => {});
      throw error;
    }
  } finally {
    if (!captured) writer.finish();
  }
}

export function downloadBlob(
  blob: Blob,
  name: string,
  source: ObservationSource | undefined = currentObservationSource(),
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
