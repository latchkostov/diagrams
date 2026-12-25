// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { collectEvidence } from "../checks/evidence";
import { runChecks } from "../checks/run";
import * as files from "../interop/files";
import * as copying from "../interop/ui/copyText";
import type { DiagramFile } from "../model/types";
import { headroomOf, outagesOf, shop } from "../test/reportSource";
import { ReportDialog, type ReportDialogProps } from "./ReportDialog";
import type { Workers } from "./work";

const picture = { url: "data:image/png;base64,AAAA", width: 600, height: 200 };
const workersOf = (d: DiagramFile): Workers => ({
  picture: async () => picture,
  checks: async () => runChecks(d),
  headroom: async (_s, _p, { workload }) => headroomOf(...workload),
  simulations: async () => collectEvidence(d, { drills: true, results: true }),
  outages: async (_s, _p, { traffic }) => outagesOf(d, traffic ?? undefined),
});
const rush: DiagramFile = shop({
  simulations: [
    {
      id: "rush",
      title: "The sale opens",
      durationMs: 3000,
      traffic: [{ id: "t", node: "web", shape: { kind: "burst", count: 5, spreadMs: 1000 } }],
      expectations: [{ id: "x", label: "All stored", metric: { node: "db", field: "processed" }, op: "==", value: 5 }],
    },
  ],
});

let root: Root;
let host: HTMLElement;
const at = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="report-${id}"]`)!;
const click = (id: string) => act(async () => at(id).click());
const page = () => at<HTMLIFrameElement>("page").getAttribute("srcdoc")!;
const ready = () => at("status").dataset.ready === "true";
const settled = () => vi.waitFor(async () => (await act(async () => {}), expect(ready()).toBe(true)));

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
const open = async (diagram: DiagramFile, over: Partial<ReportDialogProps> = {}) => {
  const onClose = vi.fn();
  await act(async () =>
    root.render(
      <ReportDialog
        diagram={diagram}
        baseName="corner-shop"
        onClose={onClose}
        workers={workersOf(diagram)}
        now={new Date(2026, 11, 25)}
        {...over}
      />,
    ),
  );
  return onClose;
};

it("previews the very page it saves, and saves nothing before it's ready", async () => {
  const saved = vi.spyOn(files, "downloadBlob").mockImplementation(() => {});
  let finish!: () => void;
  const workers = {
    ...workersOf(rush),
    checks: () => new Promise<never>((_, fail) => (finish = () => fail(new Error()))),
  };
  await open(rush, { workers });
  for (const id of ["print", "copy", "save-markdown", "save-html"])
    expect(at<HTMLButtonElement>(id).disabled, id).toBe(true);
  expect(page()).toContain("Still being worked out");
  await act(async () => finish());
  await settled();
  await click("save-html");
  const [blob, name, source] = saved.mock.calls[0];
  expect(name).toBe("corner-shop-review.html");
  // Not the Interactive HTML that a tutorial step waits for.
  expect(source).toBeNull();
  expect(await (blob as Blob).text()).toBe(page());
  await click("save-markdown");
  expect(saved.mock.calls[1][1]).toBe("corner-shop-review.md");
  expect(await (saved.mock.calls[1][0] as Blob).text()).toMatch(/^# Corner shop\n/);
});

it("leaves out what's unticked, and stops working on it", async () => {
  const stopped = vi.fn();
  const outages: Workers["outages"] = (signal) => {
    signal.addEventListener("abort", stopped);
    return new Promise<never>(() => {});
  };
  await open(rush, { workers: { ...workersOf(rush), outages } });
  await vi.waitFor(
    async () => (await act(async () => {}), expect(at("section-outages").dataset.status).toBe("running")),
  );
  expect(ready()).toBe(false);
  expect(page()).toContain('id="outages"');
  await click("include-outages");
  expect(stopped).toHaveBeenCalledOnce();
  expect(ready()).toBe(true);
  expect(page()).not.toContain('id="outages"');
  expect(page()).toContain('id="limits"');
});

it("stops everything when it's closed", async () => {
  const stopped = vi.fn();
  const picture: Workers["picture"] = (signal) => {
    signal.addEventListener("abort", stopped);
    return new Promise<never>(() => {});
  };
  const onClose = await open(rush, { workers: { ...workersOf(rush), picture } });
  await click("close");
  expect(onClose).toHaveBeenCalledOnce();
  await act(async () => root.render(null));
  expect(stopped).toHaveBeenCalledOnce();
});

it("says which piece failed, still gives the rest, and tries it again", async () => {
  const outages = vi.fn<Workers["outages"]>().mockRejectedValueOnce(new Error("secret internals"));
  outages.mockResolvedValue({ status: "none", why: "traffic" });
  await open(rush, { workers: { ...workersOf(rush), outages } });
  await settled();
  expect(at("status").textContent).toBe("Ready, but 1 section couldn't be worked out.");
  expect(page()).toContain("something went wrong");
  expect(page()).not.toContain("secret internals");
  await click("retry-outages");
  await settled();
  expect(at("status").textContent).toBe("The report is ready.");
  expect(at("retry-outages")).toBeNull();
});

it("starts from the diagram's own traffic, or a simulation's when nothing else is sent, and can change", async () => {
  await open(rush);
  await settled();
  const pick = at<HTMLSelectElement>("traffic");
  expect(pick.value).toBe("");
  expect(page()).toContain("With the traffic set on the diagram.");
  await act(async () => {
    pick.value = "sim:rush";
    pick.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await settled();
  expect(page()).toContain("With the traffic of the simulation “\u2068The sale opens\u2069”.");
  await act(async () => root.render(null));
  const quiet = {
    ...rush,
    nodes: rush.nodes.map((n) => ({ ...n, props: n.id === "web" ? { ratePerSec: 0 } : n.props })),
  };
  await open(quiet);
  expect(at<HTMLSelectElement>("traffic").value).toBe("sim:rush");
});

it("offers no section that has nothing to say", async () => {
  await open(shop());
  await settled();
  expect(at<HTMLInputElement>("include-simulations").disabled).toBe(true);
  expect(at("section-simulations").textContent).toContain("No simulations saved");
  expect(page()).not.toContain('id="simulations"');
  expect(at("traffic")).toBeNull();
  await act(async () => root.render(null));
  await open(shop({ nodes: [], edges: [] }));
  expect(at("status").textContent).toBe("There's nothing on this diagram to report yet.");
  expect(at("page")).toBeNull();
  expect(at<HTMLButtonElement>("save-html").disabled).toBe(true);
});

it("reports a diagram of only notes: their words and a picture, and no numbers", async () => {
  const d = shop({
    nodes: [],
    edges: [],
    annotations: [{ id: "n", kind: "note", text: "Ask **Ops** first", x: 0, y: 0, width: 200, height: 120 }],
  });
  await open(d);
  await settled();
  expect(at("status").textContent).toBe("The report is ready.");
  for (const id of ["picture", "components"]) expect(at<HTMLInputElement>(`include-${id}`).disabled, id).toBe(false);
  for (const id of ["capacity", "simulations", "outages", "checks", "cost"]) {
    expect(at<HTMLInputElement>(`include-${id}`).disabled, id).toBe(true);
    expect(at(`section-${id}`).textContent).toContain("No components");
  }
  expect(at("section-components").textContent).toBe("Notes on the diagram");
  const shown = new DOMParser().parseFromString(page(), "text/html");
  expect([...shown.querySelectorAll("h2, h3")].map((h) => h.textContent)).toEqual(["Diagram", "Notes on the diagram"]);
  expect(shown.querySelector("blockquote")!.innerHTML).toBe("<p>Ask <strong>Ops</strong> first</p>");
  expect(shown.querySelector("figure img")).not.toBeNull();
  expect(shown.querySelectorAll("ul:empty")).toHaveLength(0);
  expect(shown.body.textContent).not.toMatch(/estimated|0 components|measured/);
  const copy = vi.spyOn(copying, "copyText").mockResolvedValue(true);
  await click("copy");
  expect(copy.mock.calls[0][0]).toContain("Notes can't be drawn in Markdown.");
  expect(copy.mock.calls[0][0]).not.toContain("mermaid");
});

it("reports a description, when that's all there is", async () => {
  await open(shop({ nodes: [], edges: [], description: "To be drawn." }));
  await settled();
  expect(at<HTMLInputElement>("include-picture").disabled).toBe(true);
  expect(page()).toContain("<p>To be drawn.</p>");
});

it("works everything out from the diagram as it is, and cleans only what's written", async () => {
  const d = shop({ title: "Shop\u202e" });
  d.nodes[1].label = "Orders\u2028API\u202e";
  d.nodes[2].label = "\u202e";
  const workers = workersOf(d);
  const headroom = vi.fn(workers.headroom);
  await open(d, { workers: { ...workers, headroom } });
  await settled();
  expect(headroom.mock.calls[0][2].workload[0]).toBe(d);
  const copy = vi.spyOn(copying, "copyText").mockResolvedValue(true);
  await click("copy");
  const text = copy.mock.calls[0][0];
  // Mermaid's own lines aren't broken by one in a name, and a name with nothing in it is the id.
  expect(text).toContain('"Orders<br/>API"');
  expect(text).toContain('"db"');
  for (const made of [text, page()]) expect(made).not.toMatch(/[\u202e\u2028]/);
});

it("copies the Markdown, and says so when the clipboard is blocked", async () => {
  const copy = vi.spyOn(copying, "copyText").mockResolvedValue(true);
  await open(shop());
  await settled();
  await click("copy");
  expect(copy.mock.calls[0][0]).toMatch(/^# Corner shop\n[\s\S]*## What these numbers rest on/);
  copy.mockResolvedValue(false);
  await click("copy");
  expect(copy).toHaveBeenCalledTimes(2);
});

it("prints the report, once its page has loaded", async () => {
  await open(shop());
  await settled();
  const print = vi.fn();
  const frame = at<HTMLIFrameElement>("page");
  Object.defineProperty(frame, "contentWindow", { value: { print }, configurable: true });
  await act(async () => void frame.dispatchEvent(new Event("load")));
  await click("print");
  expect(print).toHaveBeenCalledOnce();
  // Its page changed and hasn't loaded yet: it waits, or an old report would come out of the printer.
  const hold = (e: Event) => e.stopImmediatePropagation();
  document.addEventListener("load", hold, true);
  await click("include-cost");
  await click("print");
  expect(print).toHaveBeenCalledOnce();
  document.removeEventListener("load", hold, true);
  await act(async () => void frame.dispatchEvent(new Event("load")));
  expect(print).toHaveBeenCalledTimes(2);
  // Asked to print, and changed before that page loaded: nobody asked for the new one, now or after going back to it.
  document.addEventListener("load", hold, true);
  await click("include-checks");
  await click("print");
  await click("include-components");
  document.removeEventListener("load", hold, true);
  await act(async () => void frame.dispatchEvent(new Event("load")));
  await click("include-components");
  await act(async () => void frame.dispatchEvent(new Event("load")));
  expect(print).toHaveBeenCalledTimes(2);
});
