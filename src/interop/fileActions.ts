import type { Action, ActionContext, MenuItem, MenuNode } from "../editor/actions";
import type { InteropApi } from "./useInterop";
// A product name, identical in every language.
const DRAWIO = "draw.io";

import { t, msg } from "../i18n";
import { getStencil } from "../stencils/registry";

const isSource = (ctx: ActionContext, id = ctx.nodeId) => {
  const node = id ? ctx.editor.getNode(id) : undefined;
  return !!node && getStencil(node.stencil).simRole === "source";
};

/**
 * The canvas right-click "Export" submenu. Saving and opening stay in the File menu (and Ctrl+S /
 * Ctrl+O); the right-click keeps only what acts on the picture in front of you. Item names match
 * the File menu exactly.
 */
export function fileActions(get: () => InteropApi): Action[] {
  const item = (id: string, label: string, run: () => unknown, hint?: string, keywords?: string): MenuItem => ({
    type: "item",
    id,
    label,
    hint,
    keywords,
    run: () => void run(),
  });
  return [
    {
      // Ctrl+K only: the File menu's Privacy ▸ and the badge beside the title are the visible controls.
      id: "file.private",
      modes: ["edit", "live"],
      section: "file",
      targets: ["canvas"],
      paletteOnly: true,
      label: () => (get().privacy() ? t("fileDialog.makeNotPrivate") : t("fileDialog.makePrivate")),
      icon: "lock",
      enabled: () => get().privacy() !== "local-only",
      hint: () => (get().privacy() === "local-only" ? t("fileDialog.alwaysPrivate") : undefined),
      run: () => void get().setPrivate(!get().privacy()),
    },
    {
      // Ctrl+K only, while the open diagram has one: the import toast's Details is the visible way in.
      id: "file.import-report",
      modes: ["edit", "live"],
      section: "file",
      targets: ["canvas"],
      paletteOnly: true,
      label: msg("importReport.importReport"),
      icon: "info",
      when: () => !!get().importReport,
      run: () => get().openImportReport(),
    },
    {
      id: "node.csv-traffic",
      modes: ["edit", "live"],
      section: "simulation",
      targets: ["node"],
      order: 21,
      label: msg("menu.csvTraffic"),
      icon: "traffic",
      when: (ctx) => isSource(ctx),
      run: (ctx) => get().openTraffic(ctx.nodeId),
    },
    {
      // Ctrl+K only: dropping the file, or a source's own menu, is the usual way.
      id: "canvas.csv-traffic",
      modes: ["edit", "live"],
      section: "simulation",
      targets: ["canvas"],
      paletteOnly: true,
      label: msg("menu.csvTraffic"),
      icon: "traffic",
      // With one source selected the palette has that source's own command.
      when: (ctx) => {
        const { nodeIds } = ctx.editor.getSelection();
        return nodeIds.length !== 1 || !isSource(ctx, nodeIds[0]);
      },
      run: () => get().openTraffic(),
    },
    {
      // Ctrl+K only: opening the file asks, and the File menu's Import from has it too.
      id: "file.newer-traces",
      modes: ["edit", "live"],
      section: "file",
      targets: ["canvas"],
      paletteOnly: true,
      label: msg("file.newerTraces"),
      icon: "layout",
      when: () => !get().tutorial,
      run: () => get().openNewerTraces(),
    },
    // Ctrl+K only: the File menu's Versions is the visible way in. A lesson's practice diagram has no history.
    ...(
      [
        ["file.versions", msg("file.versionHistory"), "list"],
        ["file.save-version", msg("file.saveVersion"), "save"],
        ["file.compare", msg("file.compare"), undefined],
      ] as const
    ).map(([id, label, versions]): Action => ({
      id,
      modes: ["edit", "live"],
      section: "file",
      targets: ["canvas"],
      paletteOnly: true,
      label,
      icon: "layout",
      when: () => !versions || !get().tutorial,
      run: () => get().openCompare(versions),
    })),
    {
      // Ctrl+K, and the list of comments: only a diagram with review comments has two kinds of file.
      id: "file.export-without-comments",
      modes: ["edit", "live"],
      section: "file",
      targets: ["canvas"],
      paletteOnly: true,
      label: msg("file.saveWithoutComments"),
      icon: "download",
      when: () => get().hasComments(),
      run: () => void get().exportWithoutComments(),
    },
    {
      // Replaces the editor's built-in JSON-only Export submenu.
      id: "canvas.export",
      modes: ["edit", "live"],
      section: "file",
      targets: ["canvas"],
      order: 20,
      label: msg("fileToast.export"),
      icon: "download",
      children: (): MenuNode[] => [
        item("export:png", t("file.exportPng"), () => get().exportPng({ scale: 2 }), "2×"),
        // Every way out, safest first, each saying who can open it: the File menu's Share… (and so Ctrl+K's).
        item(
          "export:share",
          t("file.share"),
          () => get().openShareChooser(),
          get().privacy() ? t("fileDialog.private") : undefined,
          "link password embed public send",
        ),
        { type: "separator" },
        item("export:json", t("export.file"), () => get().exportNative(), ".diagram.json"),
        item("export:image", t("export.image"), () => get().openImageOptions(), t("fileDialog.pngOrSvg")),
        item("export:html", t("export.html"), () => get().openHtmlExport(), ".html"),
        item(
          "export:report",
          t("export.report"),
          () => get().openReport(),
          ".html .md",
          "design review document pdf print markdown confluence notion",
        ),
        item(
          "export:loadtest",
          t("export.loadTest"),
          () => get().openLoadTest(),
          ".js",
          "stress performance results grafana",
        ),
        item("export:drawio", DRAWIO, () => get().exportDrawio(), ".drawio"),
        item("export:mermaid-download", t("export.mermaidFile"), () => get().downloadMermaid(), ".mmd"),
        item("export:mermaid", t("export.copyMermaid"), () => get().copyMermaid()),
      ],
    },
  ];
}
