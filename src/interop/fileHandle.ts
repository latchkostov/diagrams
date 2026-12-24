import { t } from "../i18n";
import { createFileWriter, writeStream, type FileHandle } from "./files";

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
  new FileHandleError(
    reason === "stale"
      ? t("fileDialog.savedFileUnavailable", { value0: name })
      : t("fileDialog.permissionToSaveValue0WasntGranted", { value0: name }),
    reason,
    cause,
  );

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
      if (writer.signal.aborted) throw err;
      throw classifyHandleError(err, name) ?? err;
    }
    await writeStream(handle, text, writer, out);
  } finally {
    if (!captured) writer.finish();
  }
}
