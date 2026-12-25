import { formatBytes } from "../../i18n/format";
import { LIMITS } from "../native";
import { t } from "../../i18n";
import { commentCount } from "../../model/comments";
import type { DiagramFile } from "../../model/types";

/** Failure text loads only after an operation fails; pickers still open directly from the gesture. */
export type FileFailureAction = string | { action: "saveProvider" | "openProvider" | "image"; name: string };
export function fileFailure(action: FileFailureAction, error: string): string {
  if (typeof action === "string") return t("fileToast.failed", { action, error });
  const { name } = action;
  switch (action.action) {
    case "saveProvider":
      return t("fileToast.providerSaveFailed", { provider: name, error });
    case "openProvider":
      return t("fileToast.providerOpenFailed", { provider: name, error });
    case "image":
      return t("fileToast.imageFailed", { format: name, error });
  }
}

export const nativeExported = (nodes: number, edges: number) =>
  t("fileToast.exportedNodesPluralOneNodeOtherNodes", { nodes, edges });

/** A file's message, with what became of the diagram's review comments when it has any. */
export function withCommentsNote(text: string, d: DiagramFile, included: boolean): string {
  const count = commentCount(d.comments);
  if (!count) return text;
  return `${text} ${included ? t("exportToast.withComments", { count }) : t("exportToast.noComments")}`;
}

export const importedFile = (title: string, format: string, warnings: string[]) =>
  t("fileToast.imported", { title, format, warning: warnings[0] || "none", more: Math.max(0, warnings.length - 1) });

export const downloadedFile = (name: string) => t("fileToast.downloadedNameThisBrowserCantSaveOver", { name });

export function deviceSaved(name: string, title: string, bound: boolean, stillOpen: boolean): string {
  return bound && stillOpen
    ? t("fileToast.savedToValue0CtrlSSavesHereAgain", { value0: name })
    : bound
      ? t("fileToast.savedValue0ToValue1CtrlSSavesIt", { value0: title, value1: name })
      : t("fileToast.savedValue0ToValue1TheOpenDiagram", { value0: title, value1: name });
}

export const libraryDeleted = (title: string) => t("library.deleted", { title });
export const libraryDuplicated = (title: string) => t("library.duplicated", { title });
export const libraryFailure = (action: string, error: string) => t("library.failed", { action, error });
export const libraryStorageFull = () => t("library.storageFull");
export const libraryRestoreFull = () => t("library.restoreFull");

export function importTooLarge(name: string, bytes: number, traces = false): string {
  const values = {
    name,
    size: formatBytes(bytes, { unit: "megabyte", minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    limit: formatBytes(LIMITS.maxTextChars, { unit: "megabyte", minimumFractionDigits: 0, maximumFractionDigits: 0 }),
  };
  return traces ? t("fileToast.tracesTooLarge", values) : t("fileToast.tooLarge", values);
}

export { formatImportMessage } from "./importMessages";
// Which of the two importTooLarge says: read with it, only when a file is too large.
export { sniffInfra } from "../sniff";
