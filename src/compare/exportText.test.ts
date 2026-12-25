import { describe, expect, it } from "vitest";
import { importText } from "../interop/formats";
import { diagramToDrawio } from "../interop/drawio/write";
import { diagramToMermaid } from "../interop/mermaid/write";
import { serializeNative } from "../interop/native";
import { shopAfter, shopBefore } from "../lab/compareFixture";
import type { DiagramFile } from "../model/types";
import { compareVersions, countEntries } from "./compare";
import { asMarkdown, asText } from "./exportText";

const names = { older: "\u2068Shop\u2069", newer: "Shop (now)" };

describe("the copied list", () => {
  const { entries } = compareVersions(shopBefore, shopAfter);

  it("reads as plain text, without the screen's direction marks", () => {
    const text = asText(names, entries);
    expect(text).not.toMatch(/[\u2066-\u2069]/);
    expect(text.split("\n").slice(0, 14)).toMatchInlineSnapshot(`
      [
        "Changes from Shop to Shop (now)",
        "",
        "2 added, 2 removed, 6 changed, and 1 moved",
        "",
        "Components",
        "",
        "- Added: Invoices (PostgreSQL)",
        "- Removed: Basket cache (Redis Cache)",
        "  - Boundary: Backend",
        "- Changed: Email sender (Service)",
        "  - Replicas: 1 → 2",
        "- Changed: Paid orders (Service Bus Queue)",
        "  - Max deliveries: 3 → 5",
        "- Moved: Shop website (Web Browser)",
      ]
    `);
  });

  it("is a Markdown list for a pull request", () => {
    expect(asMarkdown(names, entries).split("\n").slice(0, 14)).toMatchInlineSnapshot(`
      [
        "### Changes from Shop to Shop (now)",
        "",
        "2 added, 2 removed, 6 changed, and 1 moved",
        "",
        "**Components**",
        "",
        "- Added: **Invoices** (PostgreSQL)",
        "- Removed: **Basket cache** (Redis Cache)",
        "  - Boundary: Backend",
        "- Changed: **Email sender** (Service)",
        "  - Replicas: 1 → 2",
        "- Changed: **Paid orders** (Service Bus Queue)",
        "  - Max deliveries: 3 → 5",
        "- Moved: **Shop website** (Web Browser)",
      ]
    `);
  });

  it("takes a diagram's names literally in Markdown", () => {
    const named = (label: string): DiagramFile => ({
      ...shopBefore,
      nodes: shopBefore.nodes.map((n) => (n.id === "web" ? { ...n, label } : n)),
    });
    const text = asMarkdown(names, compareVersions(shopBefore, named("<img src=x> *Web* [a](b)\n# Big")).entries);
    expect(text).toContain("\\<img src=x\\> \\*Web\\* \\[a\\](b) \\# Big");
  });

  it("says so when nothing differs", () => {
    expect(asText(names, [])).toBe("Changes from Shop to Shop (now)\n\nNo differences\n");
  });
});

describe("files of different formats", () => {
  const read = async (text: string, file: string): Promise<DiagramFile> => {
    const outcome = await importText(text, file);
    if (outcome.ok !== true) throw new Error("not read");
    return outcome.diagram;
  };

  it("finds nothing after a trip through the app's own file", async () => {
    expect(compareVersions(shopAfter, await read(serializeNative(shopAfter), "shop.diagram.json")).entries).toEqual([]);
  });

  it("finds every component again in the draw.io and Mermaid copies", async () => {
    for (const [text, file] of [
      [diagramToDrawio(shopAfter), "shop.drawio"],
      [diagramToMermaid(shopAfter), "shop.mmd"],
    ]) {
      const { entries } = compareVersions(shopAfter, await read(text, file));
      const { added, removed } = countEntries(entries.filter((e) => e.kind === "nodes" || e.kind === "edges"));
      expect({ file, added, removed }).toEqual({ file, added: 0, removed: 0 });
    }
  });

  it("shows what an older Mermaid sketch didn't have yet", async () => {
    const { entries } = compareVersions(await read(diagramToMermaid(shopBefore), "shop.mmd"), shopAfter);
    const said = (status: string) =>
      entries.filter((e) => e.kind === "nodes" && e.status === status).map((e) => e.name);
    expect(said("added")).toEqual(["Invoices"]);
    expect(said("removed")).toEqual(["Basket cache"]);
  });
});
