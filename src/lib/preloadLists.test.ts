import { expect, it } from "vitest";
import { neededPreloads, type PreloadChunk } from "../../scripts/preload-lists";

const chunk = (fileName: string, imports: string[] = [], css: string[] = [], isEntry = false): PreloadChunk => ({
  fileName,
  imports,
  isEntry,
  viteMetadata: { importedCss: new Set(css) },
});
const needed = neededPreloads(
  new Map(
    [
      chunk("index.js", ["shell.js"], ["index.css"], true),
      chunk("shell.js"),
      chunk("canvas.js", ["shell.js", "shared.js"], ["canvas.css"]),
      chunk("shared.js", [], ["shared.css"]),
      chunk("dialog.js", ["shell.js", "shared.js", "forms.js"], ["dialog.css"]),
      chunk("panel.js", ["shell.js", "shared.js", "forms.js"]),
      chunk("plain.js", ["shared.js"]),
      chunk("forms.js"),
    ].map((c) => [c.fileName, c]),
  ),
);

it("leaves out what the page has, and what the importing chunk came with", () => {
  const scripts = ["panel.js", "shell.js", "shared.js", "forms.js"];
  expect(needed("panel.js", scripts, "canvas.js")).toEqual(["forms.js"]);
  // The page itself has only its own: shared.js is new to it, and brings a stylesheet.
  expect(needed("panel.js", scripts, "index.js")).toEqual(["panel.js", "shared.js", "forms.js"]);
});

it("keeps the imported chunk when a stylesheet comes with it, which Vite waits for before it imports", () => {
  expect(needed("dialog.js", ["dialog.js", "forms.js"], "canvas.js")).toEqual(["dialog.js", "forms.js"]);
  expect(needed("forms.js", ["forms.js"], "canvas.js")).toEqual([]);
  // Styles that are there already are no reason to.
  expect(needed("plain.js", ["plain.js", "shared.js"], "canvas.js")).toEqual([]);
});

it("keeps every file for a chunk it doesn't know, save the page's", () => {
  expect(needed("forms.js", ["forms.js", "shell.js", "shared.js"], "other.js")).toEqual(["shared.js"]);
});

it("stops the build when there is more than one page: what one loaded isn't there on the other", () => {
  const pages = [chunk("index.js", [], [], true), chunk("embed.js", [], [], true)];
  expect(() => neededPreloads(new Map(pages.map((c) => [c.fileName, c])))).toThrow("2 entries (index.js, embed.js)");
});
