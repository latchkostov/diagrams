import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Everything in Live that points at a component, and what it does when that component is inside a collapsed boundary
// (docs/design-review/2026-12-25-live-on-a-summary.md has the reasons). The rule: what the run says by itself lights
// the card, and the picture stays; what a person asks to see opens the boundary. The browser tests are in
// tests/e2e/collapse-live.spec.ts.

type Decision =
  /** Drawn on the card or the line that stands for it; the picture doesn't move. */
  | "card"
  /** A person asked for this component: its boundary opens. */
  | "opens"
  /** Only about what is on the canvas: with the component out of sight, so is this. */
  | "with the component"
  /** The document or the run by id, whatever is drawn. */
  | "whole diagram";

/** Every file of Live's that finds something on the canvas, or takes someone to it. */
const DECIDED: Record<string, Decision> = {
  // The narration's note, its callout and the view that follows it; what's in trouble; a followed message's path.
  "session/useTraceSpotlight.ts": "card",
  "NoteCallout.tsx": "card",
  "narrationSubject.ts": "whole diagram", // A component's id, which LiveSession puts on the card.
  "LiveSession.tsx": "opens", // The note's Details. The view that follows the trouble goes to the card.
  // Messages, the marks on lines and cards, and what words and callouts keep clear of.
  "session/RendererLoop.tsx": "card",
  "session/useFrameLoop.tsx": "card",
  "rendererShared.ts": "card",
  "liveScene.ts": "card",
  "decorationTargets.ts": "card",
  "useFloatingPlacement.ts": "card",
  // A message in slow motion, hop by hop. A hop inside a card is said on the card.
  "slowmo/controller.ts": "card",
  "slowmo/door.ts": "with the component", // Whether something drawn is selected, which Esc clears first.
  "slowmo/browser.ts": "with the component",
  "traceCardLayout.ts": "card",
  // A click while the simulation editor asks for a component: a card opens (SummaryLayer), to pick from.
  "SimPanel.tsx": "opens",
  // Readouts at a component. Its card says its own (trouble.ts): one line, not a column of badges.
  "NodeBadges.tsx": "with the component",
  "badgeSemantics.ts": "with the component",
  "badgeViewport.ts": "with the component",
  "HoverCard.tsx": "with the component",
  "CallPills.tsx": "with the component",
  "CapacityLayer.tsx": "with the component",
  // Its keys act on what is focused or pointed at, which is drawn.
  "session/useLiveKeyboard.ts": "with the component",
  // A cache's origin, from the menu of the cache.
  "cacheOriginMenu.ts": "opens",
  // Names and settings from the document. One that adds or connects says "Expand all to move, add or connect things".
  "liveEdits.ts": "whole diagram",
  "trafficOffers.ts": "whole diagram",
  "session/useLiveFixes.ts": "whole diagram",
  "addConsumer.ts": "whole diagram",
  "threadFixes.ts": "whole diagram",
};
const POINTS =
  /nodeLookup|\.react-flow__(?:node|edge)|getInternalNode|editor\.(?:select|getNode)\(|node-badge-|capacity-node-|narration/;

/** Live's own context-menu commands: which can be used on a card. A component's own wait until it's on the canvas. */
const ON_A_BOUNDARY = ["sim.fault"];

const live = (path: string) => readFileSync(`src/live/${path}`, "utf8");
const files = readdirSync("src/live", { recursive: true, encoding: "utf8" })
  .map((f) => f.replaceAll("\\", "/"))
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.|Lab/.test(f));

describe("what points at a component in Live", () => {
  it("has decided what each does when the component is inside a card", () => {
    // Something new: does the run say it, or did a person ask for it? Then decide above, and test it in the browser.
    const code = (f: string) => live(f).replace(/^\s*(?:\/\/|\/?\*).*$/gm, "");
    const found = files.filter((f) => POINTS.test(code(f)) && !DECIDED[f]);
    expect(found.join()).toBe("");
    expect(Object.keys(DECIDED).filter((f) => !files.includes(f))).toEqual([]);
  });

  it("offers on a card what can be done to a boundary", () => {
    const actions = live("liveActions.ts").split(/\n {4}\{\n/);
    const onGroups = actions.flatMap((a) => (/targets: \[[^\]]*"group"/.test(a) ? /id: "([^"]+)"/.exec(a)![1] : []));
    expect(onGroups).toEqual(ON_A_BOUNDARY);
  });

  it("asks the summary by its handle on the canvas, and imports nothing of its code", () => {
    const imports = files.flatMap((f) => live(f).match(/^import .*canvas\/summary\/.*$/gm) ?? []);
    expect(imports.length).toBeGreaterThan(0);
    for (const line of imports) expect(line).toMatch(/^import type /);
  });
});
