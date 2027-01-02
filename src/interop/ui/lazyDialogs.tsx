import { lazyComponent } from "../../lib/lazyLoad";
import { loadingDialog } from "./loadingDialog";
import { LINKS_OFF_MESSAGE } from "../../lib/deployment";
import { t } from "../../i18n";
import { withCatalogs } from "../../i18n/surfaces";

export { loadingDialog };

// The import / export dialogs load the first time one opens, or earlier: when the File menu opens, or once
// the app is idle (preloadDialogs). None of them is part of the first view.

/**
 * The dialogs that make links, only in a copy deployed with share links (src/lib/deployment.ts's SHARE_LINKS).
 * Embed stays: without links it offers only the embed whose diagram the host's page supplies.
 * Read here as the build's literal, not through deployment.ts: the bundler drops a lazy import's code only when
 * its condition is a literal in the module that imports it, and an export only when the `import()` is read
 * directly (`import(…).then((m) => m.X)`, not through a helper) (src/lib/deployment.build.test.ts checks).
 */
declare const __DEPLOYMENT_SHARE_LINKS__: boolean;
const LINKS = __DEPLOYMENT_SHARE_LINKS__;
const linksOff = () => Promise.reject(new Error(LINKS_OFF_MESSAGE));

export const ShareDialog = lazyComponent(
  LINKS
    ? () =>
        withCatalogs(
          ["exports"],
          import("./dialogs").then((m) => m.ShareDialog),
        )
    : linksOff,
  loadingDialog(() => t("fileDialog.shareLink")),
);
export const EmbedDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./dialogs").then((m) => m.EmbedDialog),
    ),
  loadingDialog(() => t("fileDialog.embedCode")),
);
/** File ▸ Share…: every way out, safest first; each of its rows opens one of the dialogs here, or saves the file. */
export const ShareChooserDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./ShareChooser").then((m) => m.ShareChooser),
    ),
  loadingDialog(() => t("share.title")),
);
export const ImageDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./dialogs").then((m) => m.ImageDialog),
    ),
  loadingDialog(() => t("fileDialog.exportImage")),
);
export const PasteDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./dialogs").then((m) => m.PasteDialog),
    ),
  loadingDialog(() => t("fileDialog.pasteADiagram")),
);
export const OpenLinkDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./dialogs").then((m) => m.OpenLinkDialog),
    ),
  loadingDialog(() => t("fileDialog.openAShareLink")),
);
export const PagesDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./dialogs").then((m) => m.PagesDialog),
    ),
  loadingDialog(() => t("fileDialog.chooseAPage")),
);
export const PrivacyDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./dialogs").then((m) => m.PrivacyDialog),
    ),
  loadingDialog(() => t("privateDialog.title")),
);
export const ClearDeviceDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./dialogs").then((m) => m.ClearDeviceDialog),
    ),
  loadingDialog(() => t("clear.loadingTitle")),
);
/** File ▸ Export as ▸ Interactive HTML… (src/export): the template itself downloads only when it opens. */
export const HtmlExportDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("../../export/HtmlExportDialog").then((m) => m.HtmlExportDialog),
    ),
  loadingDialog(() => t("htmlExport.interactiveHTML")),
);
/** Password links: the dialogs and the strength hint. */
export const PasswordLinkDialog = lazyComponent(
  LINKS
    ? () =>
        withCatalogs(
          ["exports"],
          import("./passwordDialogs").then((m) => m.PasswordLinkDialog),
        )
    : linksOff,
  loadingDialog(() => t("passwordLink.linkWithPassword")),
);
export const UnlockDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./passwordDialogs").then((m) => m.UnlockDialog),
    ),
  loadingDialog(() => t("passwordLink.thisDiagramIsPasswordprotected")),
);
/** The Import report: with the first infrastructure import (it brings the stencil search and the AI swap). */
export const ImportReportDialog = lazyComponent(
  () => import("./ImportReportDialog").then((m) => m.reportWhenReady()),
  loadingDialog(() => t("importReport.importReport")),
);
/**
 * File ▸ Versions: Compare versions… (src/compare: choosing the other version, then both drawn together and as a list)
 * and the version history (src/versions).
 */
export const CompareDialog = lazyComponent(
  () =>
    withCatalogs(
      ["compare", "exports", "inspector", "simulation", "livePanels", "checks"],
      import("../../compare/CompareDialog").then((m) => m.CompareDialog),
    ),
  (props, status) =>
    loadingDialog<typeof props>(() => (props.versions ? t("file.versionHistoryTitle") : t("file.compareTitle")))(
      props,
      status,
    ),
);
/** Practise an outage on a copy of the open diagram: it runs there, drawn by the canvas and Live. */
export const PractiseDialog = lazyComponent(
  () =>
    withCatalogs(
      ["challenges", "simulation", "liveView"],
      import("../../challenges/practice/PractiseDialog").then((m) => m.practiseWhenReady()),
    ),
  loadingDialog(() => t("menu.practise")),
);
/** Traces of the system in the open diagram: a new diagram, or what changed in this one (src/tracesUpdate). */
export const TracesUpdateDialog = lazyComponent(
  () =>
    withCatalogs(
      ["compare", "exports", "imports", "inspector", "simulation", "livePanels", "checks"],
      import("../../tracesUpdate/TracesUpdateDialog").then((m) => m.TracesUpdateDialog),
    ),
  loadingDialog(() => t("file.newerTraces")),
);
/** Only cloud providers use the in-app file list, so it loads with the first one opened. */
export const StorageFilesDialog = lazyComponent(
  () =>
    withCatalogs(
      ["exports"],
      import("./StorageDialog").then((m) => m.StorageFilesDialog),
    ),
  (props, status) => loadingDialog<typeof props>(props.label)(props, status),
);

/** Warms every dialog the File menu and the canvas's Export menu can open. */
export function preloadDialogs() {
  for (const dialog of [
    ShareChooserDialog,
    ...(LINKS ? [ShareDialog, PasswordLinkDialog] : []),
    EmbedDialog,
    ImageDialog,
    PasteDialog,
    OpenLinkDialog,
    PagesDialog,
    PrivacyDialog,
    HtmlExportDialog,
  ])
    dialog.preload();
}
