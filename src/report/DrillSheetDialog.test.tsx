// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DrillSheet, type DrillSheetProps } from "../checks/ui/DrillSheet";
import { ReplayFailure, type PlayReplay } from "../checks/outageReplay";
import { setLocale } from "../i18n/load";
import * as files from "../interop/files";
import * as copying from "../interop/ui/copyText";
import { replayOf } from "../test/drillSource";
import { shop } from "../test/reportSource";
import { DrillSheetDialog, type DrillSheetDialogProps } from "./DrillSheetDialog";

const diagram = shop();
const replay = replayOf(diagram, { kind: "component", id: "db" });
const { outcome } = replay;

let root: Root;
let host: HTMLElement;
const at = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`)!;
const page = () => at("report-page").getAttribute("srcdoc")!;
const status = () => at("drill-sheet-status");
const ACTIONS = ["report-print", "report-copy", "report-save-markdown", "report-save-html"];
const disabled = () => ACTIONS.map((id) => at<HTMLButtonElement>(id).disabled);

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const open = (over: Partial<DrillSheetDialogProps> = {}) =>
  act(async () =>
    root.render(
      <DrillSheetDialog
        {...{ diagram, outcome }}
        traffic={null}
        changed={false}
        onClose={() => {}}
        play={async () => replay}
        now={new Date(2027, 0, 1)}
        {...over}
      />,
    ),
  );

it("plays the row's outage on the row's traffic, and saves nothing before it has", async () => {
  let finish!: (r: typeof replay) => void;
  const play = vi.fn<PlayReplay>(() => new Promise((resolve) => (finish = resolve)));
  await open({ play, traffic: "rush" });
  expect(play).toHaveBeenCalledTimes(1);
  expect(play.mock.calls[0][0]).toBe(diagram);
  expect(play.mock.calls[0][1]).toMatchObject({ target: { kind: "component", id: "db" }, traffic: "rush" });
  expect(status().dataset.status).toBe("playing");
  expect(disabled()).toEqual([true, true, true, true]);
  expect(at("report-page")).toBeNull();
  await act(async () => finish(replay));
  expect(status().textContent).toBe("The sheet is ready.");
  expect(disabled()).toEqual([false, false, false, false]);
  expect(page()).toContain("Drill sheet: \u2068Orders\u2069 down");
});

it("saves the page it shows, and the same as Markdown, under names of their own", async () => {
  const saved = vi.spyOn(files, "downloadBlob").mockImplementation(() => {});
  const copied = vi.spyOn(copying, "copyText").mockResolvedValue(true);
  await open();
  await act(async () => at("report-save-html").click());
  await act(async () => at("report-save-markdown").click());
  await act(async () => at("report-copy").click());
  expect(saved.mock.calls.map(([, name]) => name)).toEqual([
    "corner-shop-drill-orders.html",
    "corner-shop-drill-orders.md",
  ]);
  expect(await saved.mock.calls[0][0].text()).toBe(page());
  const markdown = await saved.mock.calls[1][0].text();
  expect(markdown).toMatch(/^# Drill sheet: Orders down/);
  expect(copied).toHaveBeenCalledWith(markdown);
});

it("names the file after the component's id when its name has no Latin letters", async () => {
  const saved = vi.spyOn(files, "downloadBlob").mockImplementation(() => {});
  const arabic = { ...diagram, nodes: diagram.nodes.map((n) => (n.id === "db" ? { ...n, label: "الطلبات" } : n)) };
  await open({ diagram: arabic });
  await act(async () => at("report-save-markdown").click());
  expect(saved.mock.calls[0][1]).toBe("corner-shop-drill-db.md");
});

it("says so, in the dialog and on the sheet, when the diagram changes while it's open", async () => {
  await open();
  expect(page()).not.toContain("was changed after");
  await open({ changed: true });
  expect(status().textContent).toContain("The diagram has changed since this outage was played");
  expect(page()).toContain("The diagram was changed after this outage was simulated");
  // Undo.
  await open();
  expect(status().textContent).toBe("The sheet is ready.");
  expect(page()).not.toContain("was changed after");
});

it("says why it couldn't be played, and tries again", async () => {
  const play = vi
    .fn<PlayReplay>()
    .mockRejectedValueOnce(new ReplayFailure("This outage took too long to play."))
    .mockResolvedValueOnce(replay);
  await open({ play });
  expect(status().textContent).toBe("This outage took too long to play.");
  expect(disabled()).toEqual([true, true, true, true]);
  await act(async () => at("drill-sheet-retry").click());
  expect(play).toHaveBeenCalledTimes(2);
  expect(status().dataset.status).toBe("ready");
  // The button that was pressed is gone.
  expect(document.activeElement).toBe(status());
});

it("stops playing when it's closed", async () => {
  let signal!: AbortSignal;
  await open({ play: (_, asked) => ((signal = asked.signal), new Promise(() => {})) });
  expect(signal.aborted).toBe(false);
  await act(async () => root.render(null));
  expect(signal.aborted).toBe(true);
});

it("is a right-to-left page in a right-to-left language", async () => {
  await act(async () => void (await setLocale("ar")));
  try {
    await open();
    expect(page()).toContain('<html lang="ar" dir="rtl">');
  } finally {
    await act(async () => void (await setLocale("en")));
  }
});

it("isn't offered from a ranking that is out of date", async () => {
  const button = () => at<HTMLButtonElement>("checks-breaks-sheet-db");
  const show = (over: Partial<DrillSheetProps>) =>
    act(async () =>
      root.render(<DrillSheet {...{ outcome }} traffic={null} stale={false} current={() => diagram} {...over} />),
    );
  await show({ stale: true });
  expect(button().disabled).toBe(true);
  expect(button().title).toBe("The diagram changed: run again first");
  // An edit that nobody has looked at yet: the press itself finds it.
  await show({ current: () => undefined });
  expect(button().disabled).toBe(false);
  await act(async () => button().click());
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("gives the focus to the row when the button it came from can't be used any more", async () => {
  const show = (over: Partial<DrillSheetProps> = {}) =>
    act(async () =>
      root.render(
        <ol>
          <li>
            <button type="button" data-breaks-head data-testid="head" />
            <DrillSheet {...{ outcome }} traffic={null} stale={false} current={() => diagram} {...over} />
          </li>
        </ol>,
      ),
    );
  const close = async () => {
    expect(at("drill-sheet-dialog")).not.toBeNull();
    await act(async () =>
      at("drill-sheet-dialog").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(at("drill-sheet-dialog")).toBeNull();
  };
  await show();
  const button = at<HTMLButtonElement>("checks-breaks-sheet-db");
  button.focus();
  await act(async () => button.click());
  await close();
  expect(document.activeElement).toBe(button);
  await act(async () => button.click());
  await show({ stale: true });
  await close();
  expect(button.disabled).toBe(true);
  expect((document.activeElement as HTMLElement).dataset.testid).toBe("head");
});
