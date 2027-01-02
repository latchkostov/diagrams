import { searchStencils } from "../lib/stencilDisplaySearch";
import { galleryRoleMeta } from "./galleryRoles";
import { stencils } from "../stencils/registry";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { catalogs } from "virtual:i18n/catalogs";
import { state, t, type Catalog } from "./index";
import { categoryLabel, shapeLabel } from "./chrome";
import { DEFAULT_ANNOTATION_SHAPES } from "../model/annotations";
import { FirstRunHint } from "../canvas/FirstRunHint";
import { Palette } from "../canvas/Palette";
import { GalleryView } from "../gallery/GalleryView";
import { SettingsProvider } from "../harness/SettingsProvider";
import * as stencilIcons from "../stencils/iconUrls";
import { ActionRegistry, builtinSections, type MenuItem } from "../editor/actions";
import { builtinActions, quickAddMenu } from "../editor/builtinActions";
import { actionCommands, paletteLabel, stencilScore } from "../palette/sources";
import { relationChangeMessage } from "../editor/editMessages";
import { relationChangeText, type RelationChange } from "../stencils/relations";
import en from "./en";
import { getStencil } from "../stencils/registry";
import type { EditorApi } from "../editor/types";

afterEach(() => {
  state.l = "en";
  state.c = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** New in English, and not translated yet: take a key out once every language has it. */
const AWAITING = new Set([
  "menu.collapse",
  "menu.expand",
  "menu.collapseAll",
  "menu.expandAll",
  "canvas.collapsedBoundary",
  "canvas.componentCount",
  "canvas.rolledConnections",
  "canvas.andMore",
  "canvas.dependMutually",
  "canvas.expandNamed",
  "canvas.collapseNamed",
  "canvas.boundaryCollapsed",
  "canvas.boundaryExpanded",
  "canvas.collapsedTo",
  "canvas.expandedAll",
  "canvas.expandToMove",
  "canvas.collapseNeedsBoundaries",
  "canvas.troubleFailing",
  "canvas.troubleRefusing",
  "canvas.troublePaused",
  "canvas.troubleRecovering",
  "canvas.troubleAttention",
  "canvas.lineRate",
  "canvas.cardDeleted",
  "canvas.cardsDeleted",
  "menu.csvTraffic",
  "menu.whatBreaksDown",
  "menu.whatBreaksCut",
  "menu.practise",
  "menu.comment",
  "menu.commentHere",
  "menu.comments",
  "menu.showComments",
]);

it.each(Object.keys(catalogs).filter((code) => code !== "en-XA"))(
  "%s: every canvas-chrome message is present without translation transport artifacts",
  (code) => {
    const messages = JSON.parse(readFileSync(`src/i18n/locales/${code}.json`, "utf8")) as Record<string, string>;
    for (const key of Object.keys(en).filter(
      (key) => /^(menu|command|chrome|gallery|edit|canvas|library)\./.test(key) && !AWAITING.has(key),
    )) {
      expect(messages[key], `${code}: ${key}`).toBeTypeOf("string");
      expect(messages[key], `${code}: ${key}`).not.toMatch(/ZXQ|QXZ|\[\d{4}\]|\n/);
    }
  },
);

it.each(Object.keys(catalogs))("%s: a stencil's complete Add command remains searchable", async (code) => {
  state.l = code;
  state.c = (await catalogs[code]()).default as Catalog;
  const stencil = getStencil("postgres");
  expect(stencilScore(stencil, t("chrome.addValue", { name: stencil.label }))).toBeGreaterThan(0);
  expect(stencilScore(stencil, "add PostgreSQL")).toBeGreaterThan(0);
});

describe("original English canvas chrome", () => {
  it("preserves the zone's palette noun using action-owned annotation metadata", () => {
    const registry = new ActionRegistry(builtinSections);
    registry.register(builtinActions());
    const editor = { getAnnotation: () => ({ kind: "zone" }) } as unknown as EditorApi;
    const [command] = actionCommands(registry, [
      { target: "annotation", nodeId: "zone", selection: { nodeIds: ["zone"], edgeIds: [], groupIds: [] }, editor },
    ]);
    expect(command.label).toBe("Rename annotation");
  });

  it.each(["Win32", "MacIntel"])("preserves the footer sentence and keyboard markup on %s", (platform) => {
    vi.stubGlobal("navigator", { platform });
    const html = renderToStaticMarkup(<Palette collapsed={false} onToggle={() => {}} onAdd={() => {}} />);
    const footer = html.match(/<div class="palette-foot">(.*?)<\/div>/)?.[1];
    expect(footer).toBe(
      `Drag onto the canvas or click to add. <kbd>${platform === "MacIntel" ? "⌘K" : "Ctrl+K"}</kbd> finds anything; <kbd>?</kbd> lists shortcuts.`,
    );
  });

  it("retains menu categories, shapes and palette nouns", () => {
    expect(Object.values(categoryLabel)).toEqual([
      "Messaging",
      "Compute",
      "Data",
      "Network",
      "On-prem network",
      "Observability",
      "Security & config",
      "Clients & external",
      "Generic",
    ]);
    expect(DEFAULT_ANNOTATION_SHAPES.map((s) => shapeLabel[s])).toEqual([
      "Rectangle",
      "Rounded rectangle",
      "Ellipse",
      "Diamond",
      "Cylinder",
    ]);
    const item: MenuItem = { type: "item", id: "item.delete", label: "Delete" };
    expect(paletteLabel(item)).toBe("Delete");
    expect(paletteLabel({ ...item, id: "sim.kill", label: "Kill", paletteLabel: "Kill node" })).toBe("Kill node");
    expect(paletteLabel({ ...item, id: "sim.kill", label: "Revive", paletteLabel: "Revive node" })).toBe("Revive node");
  });

  it("retains every singular, plural and mixed stencil-change toast", () => {
    for (const count of [1, 2, 1000]) {
      for (const to of ["flow", "config", "secret", "identity", "telemetry", "deploy", "depends"] as const) {
        const changes: RelationChange[] = Array.from({ length: count }, (_, i) => ({ id: `e${i}`, from: "flow", to }));
        expect(relationChangeMessage(changes)).toBe(relationChangeText(changes));
      }
    }
    for (const changes of [
      [],
      [
        { id: "a", from: "flow", to: "config" },
        { id: "b", from: "flow", to: "secret" },
      ],
      [
        { id: "a", from: "config", to: "flow" },
        { id: "b", from: "flow", to: "secret" },
      ],
    ] as RelationChange[][])
      expect(relationChangeMessage(changes)).toBe(relationChangeText(changes));
  });

  it("keeps count-invariant wording and ungrouped counts", () => {
    expect(t("chrome.deleteValueItemsOtherValueItems", { count: 1 })).toBe("Delete 1 items");
    expect(t("chrome.deleteValueItemsOtherValueItems", { count: 1000 })).toBe("Delete 1000 items");
    expect(t("chrome.addedValueOtherValueNodesToValue", { count: 1, name: "Orders" })).toBe("Added 1 node to Orders");
    expect(t("chrome.addedValueOtherValueNodesToValueAndTookValue", { count: 2, name: "Orders", released: 1000 })).toBe(
      "Added 2 nodes to Orders and took 1000 out",
    );
  });
});

it.each(["Win32", "MacIntel"])(
  "pseudo-locale keeps the complete keyboard teaching sentence on %s",
  async (platform) => {
    vi.stubGlobal("navigator", { platform });
    state.l = "en-XA";
    state.c = (await catalogs["en-XA"]()).default as Catalog;
    const html = renderToStaticMarkup(<Palette collapsed={false} onToggle={() => {}} onAdd={() => {}} />);
    const footer = html.match(/<div class="palette-foot">(.*?)<\/div>/)?.[1];
    // The complete sentence and the localized Ctrl key each have one pair of brackets.
    expect(footer?.match(/\[/g)).toHaveLength(platform === "MacIntel" ? 1 : 2);
    expect(footer?.match(/\]/g)).toHaveLength(platform === "MacIntel" ? 1 : 2);
    expect(footer).toMatch(/^\[.*<kbd>.*<\/kbd>.*<kbd>\?<\/kbd>.*\]$/);
  },
);

it("localizes the gallery's missing-icon count inside its complete message", async () => {
  vi.spyOn(stencilIcons, "iconUrl").mockReturnValue(undefined);
  state.l = "en-XA";
  state.c = (await catalogs["en-XA"]()).default as Catalog;
  const html = renderToStaticMarkup(
    <SettingsProvider>
      <GalleryView />
    </SettingsProvider>,
  );
  const warning = html.match(/<span class="warn">(.*?)<\/span>/)?.[1];
  const count = stencils.length;
  expect(warning).toMatch(new RegExp(`^\\[ ${count} .*\\]$`));
});

it.each(["de", "ar", "en-XA"])("%s: cached actions and metadata resolve at display time", async (code) => {
  const registry = new ActionRegistry(builtinSections);
  registry.register(builtinActions());
  const editor = {
    getDiagram: () => ({ nodes: [], edges: [] }),
    getNode: () => undefined,
    getSelection: () => ({ nodeIds: [], edgeIds: [], groupIds: [] }),
  } as unknown as EditorApi;
  const context = {
    target: "node" as const,
    nodeId: "orders",
    selection: { nodeIds: ["orders"], edgeIds: [], groupIds: [] },
    editor,
  };
  const original = registry.build(context).find((n) => n.type === "item" && n.id === "node.rename") as MenuItem;
  expect(original.label).toBe("Rename");
  state.l = code;
  state.c = (await catalogs[code]()).default as Catalog;
  const translated = registry.build(context).find((n) => n.type === "item" && n.id === "node.rename") as MenuItem;
  expect(translated.label).not.toBe("Rename");
  expect(paletteLabel(translated)).not.toBe("Rename node");
  expect(categoryLabel.messaging).not.toBe("Messaging");
  expect(quickAddMenu(() => {})[0]).toMatchObject({ label: categoryLabel.messaging });
  // The SSR-based palette tests use this hook too; no component-specific locale mock is needed.
  expect(renderToStaticMarkup(<FirstRunHint simulations={2} onDismiss={() => {}} />)).not.toContain("Dismiss tip");
  if (code === "de")
    expect(stencilScore(getStencil("postgres"), "PostgreSQL hinzufügen")).toBe(
      stencilScore(getStencil("postgres"), "add PostgreSQL"),
    );
});

it.each(["de", "ja"])("%s: translated bare action labels never acquire English nouns", async (code) => {
  state.l = code;
  state.c = (await catalogs[code]()).default as Catalog;
  const actions = builtinActions();
  const editor = { getDiagram: () => ({ nodes: [{ id: "a" }, { id: "b" }, { id: "c" }] }) } as unknown as EditorApi;
  for (const [id, target] of [
    ["selection.tidy", "selection"],
    ["node.edit-sublabel", "node"],
    ["group.fit", "group"],
  ] as const) {
    const registry = new ActionRegistry();
    registry.register(actions.filter((a) => a.id === id));
    const context = {
      target,
      surface: "palette" as const,
      editor,
      selection: { nodeIds: ["a", "b", "c"], edgeIds: [], groupIds: [] },
    };
    const item = registry.build(context)[0] as MenuItem;
    expect(actionCommands(registry, [context])[0].label).toBe(item.label);
  }
});

it.each(["de", "ar", "ru"])(
  "%s: shared localized metadata is searchable after an English index was used",
  async (code) => {
    searchStencils(stencils, "store");
    state.l = code;
    state.c = (await catalogs[code]()).default as Catalog;
    expect(searchStencils(stencils, galleryRoleMeta.store.label).map((s) => s.id)).toContain("postgres");
    expect(searchStencils(stencils, categoryLabel.data).map((s) => s.id)).toContain("postgres");
    expect(searchStencils(stencils, "store").map((s) => s.id)).toContain("postgres");
  },
);
