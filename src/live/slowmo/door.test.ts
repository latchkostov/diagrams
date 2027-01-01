// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { DiagramFile } from "../../model/types";
import { t } from "../../i18n";
import { LiveController } from "../controller";
import type { SlowMotionOptions } from "./controller";
import type { SlowSource } from "./session";

// Slow motion asked for before its code (./controller.ts) is here: the download is held, failed or let through by hand.
// Live waits as it does while the session loads its script, and nothing that ended meanwhile starts anything.

const net = vi.hoisted(() => ({
  pending: [] as { resolve: () => void; reject: () => void }[],
  notify: vi.fn((_text: string, _options: { action: { run(): void; focus: boolean } }) => 7),
  dismiss: vi.fn(),
}));
vi.mock("../../interop/ui/toast", () => ({ notify: net.notify, toast: { dismiss: net.dismiss } }));
vi.mock("../../lib/lazyLoad", async (original) => {
  const real = await original<typeof import("../../lib/lazyLoad")>();
  return {
    ...real,
    // Only the door's own download is held; the script behind it loads as it is.
    loadOnce: <T>(load: () => Promise<T>) =>
      String(load).includes("controller")
        ? real.loadOnce(async () => {
            await new Promise<void>((resolve, reject) =>
              net.pending.push({ resolve, reject: () => reject(new Error("offline")) }),
            );
            return load();
          })
        : real.loadOnce(load),
  };
});

const kafka = JSON.parse(readFileSync("src/examples/kafka-order-pipeline.json", "utf8")) as DiagramFile;
const source: SlowSource = { kind: "next", node: "shopper" };
const cleanups: (() => void)[] = [];
beforeEach(() => {
  // Each test's page starts without the code.
  vi.resetModules();
  net.pending = [];
  net.notify.mockClear();
  net.dismiss.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  for (const stop of cleanups.splice(0).reverse()) stop();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

async function setup({ playing = true } = {}) {
  const { createSlowMotionDoor, preloadSlowMotion } = await import("./door");
  const controller = new LiveController(kafka, { replayDelayMs: 0 });
  controller.setTraffic(true);
  controller.step(1000);
  controller.setPlaying(playing);
  const view = {
    transform: [137, -82, 0.75],
    width: 1280,
    height: 800,
    nodeLookup: new Map(),
    domNode: null,
    unselectNodesAndEdges: vi.fn(),
  };
  const dispatch = vi.fn();
  const door = createSlowMotionDoor({
    controller,
    store: { getState: () => view } as unknown as SlowMotionOptions["store"],
    camera: { dispatch, slowmo: () => () => {}, state: {} } as unknown as SlowMotionOptions["camera"],
    presenting: false,
    reducedMotion: true,
    panelOpen: false,
    capturing: false,
  });
  let disconnect: (() => void) | undefined = door.connect();
  const leave = () => {
    disconnect?.();
    disconnect = undefined;
  };
  cleanups.push(() => controller.dispose(), leave);
  return { controller, door, view, dispatch, leave, preloadSlowMotion };
}
const press = (key: string) => {
  const e = new KeyboardEvent("keydown", { key, cancelable: true, bubbles: true });
  document.body.dispatchEvent(e);
  return e;
};
const status = (door: { session: { getState(): { status: string } } }) => door.session.getState().status;

/** The first time, the script behind the door loads too: on a busy machine that takes longer than waitFor's second. */
const plays = (door: Parameters<typeof status>[0]) =>
  vi.waitFor(() => expect(status(door)).toBe("on"), { timeout: 10_000 });

it("holds live while its code downloads, then replays from that moment and gives the view back", async () => {
  const { controller, door, view, dispatch } = await setup();
  const said = vi.fn();
  door.session.subscribe(said);
  expect(net.pending).toHaveLength(0);
  door.start(source);
  expect(door.session.getState()).toMatchObject({ status: "capturing", loading: true });
  expect(door.session.active).toBe(true);
  expect(said).toHaveBeenCalled();
  expect(controller.isHeld).toBe(true);
  expect(controller.isPlaying).toBe(false);
  const time = controller.snapshot().time;
  controller.step(1000);
  controller.setPlaying(true);
  expect(controller.snapshot().time).toBe(time);

  // The view moved meanwhile: Esc still goes back to where slow motion was asked for.
  view.transform = [-500, -300, 1.25];
  net.pending[0].resolve();
  await plays(door);
  expect(controller.snapshot().time).toBe(time);
  expect(controller.isHeld).toBe(true);
  expect(press("Escape").defaultPrevented).toBe(true);
  expect(status(door)).toBe("off");
  expect(controller.isHeld).toBe(false);
  expect(controller.isPlaying).toBe(true);
  expect(dispatch).toHaveBeenLastCalledWith({ type: "slowmo", on: false, restore: { x: 137, y: -82, zoom: 0.75 } });
});

it("leaves a paused run paused", async () => {
  const { controller, door } = await setup({ playing: false });
  door.start(source);
  net.pending[0].resolve();
  await plays(door);
  door.end();
  expect(controller.isHeld).toBe(false);
  expect(controller.isPlaying).toBe(false);
});

it("starts at once when the code is here already", async () => {
  const { door, preloadSlowMotion } = await setup();
  const { loadSlowScript } = await import("./scriptChunk");
  preloadSlowMotion();
  net.pending[0].resolve();
  await loadSlowScript();
  await vi.waitFor(async () => {
    const { loadSlowMotion } = await import("./door");
    await loadSlowMotion();
  });
  door.start(source);
  expect(door.session.getState().loading).toBe(false);
  expect(status(door)).not.toBe("off");
});

it("Escape gives live back, and the code that arrives after it starts nothing", async () => {
  const { controller, door, dispatch } = await setup();
  door.start(source);
  // A menu, and a selection, take their Escape first.
  const menu = document.body.appendChild(document.createElement("div"));
  menu.setAttribute("role", "menu");
  expect(press("Escape").defaultPrevented).toBe(false);
  menu.remove();
  expect(status(door)).toBe("capturing");
  expect(press("Escape").defaultPrevented).toBe(true);
  expect(status(door)).toBe("off");
  expect(controller.isHeld).toBe(false);
  expect(controller.isPlaying).toBe(true);
  expect(dispatch).toHaveBeenLastCalledWith({ type: "slowmo", on: false });
  net.pending[0].resolve();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(status(door)).toBe("off");
  expect(controller.isHeld).toBe(false);
  // Off, Escape is somebody else's.
  expect(press("Escape").defaultPrevented).toBe(false);
});

it("watches the message asked for last, as live was before the first", async () => {
  const { controller, door } = await setup();
  door.start(source);
  door.start({ kind: "next", node: "payments" });
  expect(net.pending).toHaveLength(1);
  net.pending[0].resolve();
  await plays(door);
  expect(controller.getState().trace?.current?.steps.some((s) => JSON.stringify(s).includes("payments"))).toBe(true);
  door.end();
  expect(controller.isPlaying).toBe(true);
});

it("a failed download gives live back and offers Retry, which starts it", async () => {
  const { controller, door } = await setup();
  door.start(source);
  net.pending[0].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(1));
  expect(status(door)).toBe("off");
  expect(controller.isHeld).toBe(false);
  expect(controller.isPlaying).toBe(true);
  const { action } = net.notify.mock.calls[0][1];
  // Focus fell to the page: the offer takes the keyboard.
  expect(action.focus).toBe(true);
  action.run();
  await vi.waitFor(() => expect(status(door)).toBe("capturing"));
  net.pending[1].resolve();
  await plays(door);
});

it("leaving Live meanwhile starts nothing, and takes the offer to Retry along", async () => {
  const { controller, door, leave } = await setup();
  door.start(source);
  net.pending[0].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(1));
  door.start(source);
  leave();
  expect(net.dismiss).toHaveBeenCalledWith(7);
  expect(status(door)).toBe("off");
  expect(controller.isHeld).toBe(false);
  net.pending[1].reject();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(net.notify).toHaveBeenCalledTimes(1);
  net.notify.mock.calls[0][1].action.run();
  expect(status(door)).toBe("off");
  expect(net.pending).toHaveLength(2);
});

it("starting it takes back the offer to Retry the start before", async () => {
  const { door } = await setup();
  door.start(source);
  net.pending[0].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(1));
  expect(net.dismiss).not.toHaveBeenCalled();
  door.start(source);
  expect(net.dismiss).toHaveBeenCalledWith(7);
  net.pending[1].resolve();
  await plays(door);
  door.end();
  // The old toast's button, pressed as it left: nothing starts.
  net.notify.mock.calls[0][1].action.run();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(status(door)).toBe("off");
});

it("any part's Retry stands for slow motion too, but not over an edit that it brings", async () => {
  const { door } = await setup();
  const { loadFailed, retryFailed } = await import("../../lib/lazyLoad");
  const edits = await import("../session/edits");
  let waiting = false;
  vi.spyOn(edits, "editsWaiting").mockImplementation(() => waiting);
  const fail = async () => {
    door.start(source);
    net.pending.at(-1)!.reject();
    await vi.waitFor(() => expect(status(door)).toBe("off"));
  };
  await fail();
  loadFailed(() => (waiting = true));
  net.notify.mock.calls[1][1].action.run();
  // The edit changes the run that slow motion was asked for.
  await vi.waitFor(() => expect(net.notify.mock.calls.at(-1)![0]).toBe(t("liveSession.askedChanged")));
  waiting = false;
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(status(door)).toBe("off");

  await fail();
  loadFailed(() => {});
  retryFailed();
  await vi.waitFor(() => expect(status(door)).toBe("capturing"));
  net.pending.at(-1)!.resolve();
  await plays(door);
});

it("a dialog that opens takes the offer back, and a Retry in it starts nothing", async () => {
  const { door } = await setup();
  const { retryFailed } = await import("../../lib/lazyLoad");
  const { openModalLayer } = await import("../../lib/modalLayers");
  door.start(source);
  net.pending[0].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(1));
  const close = openModalLayer(document.createElement("div"));
  expect(net.dismiss).toHaveBeenCalledWith(7);
  retryFailed();
  close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(status(door)).toBe("off");
  expect(net.pending).toHaveLength(1);
});

it("a download that fails under a dialog offers Retry there, which waits for the dialog to close", async () => {
  const { door, leave } = await setup();
  const { openModalLayer } = await import("../../lib/modalLayers");
  const frames = () => new Promise((resolve) => setTimeout(resolve, 50));
  const fail = async () => {
    door.start(source);
    const close = openModalLayer(document.createElement("div"));
    net.pending.at(-1)!.reject();
    await vi.waitFor(() => expect(status(door)).toBe("off"));
    return { close, action: net.notify.mock.calls.at(-1)![1].action };
  };
  const first = await fail();
  expect(first.action.focus).toBe(false);
  first.action.run();
  await frames();
  expect(status(door)).toBe("off");
  // Another dialog over it takes back only an offer, not a Retry that was pressed.
  const over = openModalLayer(document.createElement("div"));
  over();
  first.close();
  await vi.waitFor(() => expect(status(door)).toBe("capturing"));
  door.end();

  const second = await fail();
  second.action.run();
  leave();
  second.close();
  await frames();
  expect(status(door)).toBe("off");
});

const ends: Record<string, (c: LiveController) => void> = {
  "another simulation runs": (c) => void c.selectSimulation(kafka.simulations![0]),
  "the component is gone": (c) =>
    c.updateDiagram({
      ...kafka,
      nodes: kafka.nodes.filter((n) => n.id !== "shopper"),
      edges: kafka.edges.filter((e) => e.from !== "shopper" && e.to !== "shopper"),
    }),
};
it.each(Object.keys(ends))("Retry starts nothing once %s, and says so", async (end) => {
  const { controller, door } = await setup();
  door.start(source);
  net.pending[0].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(1));
  ends[end](controller);
  net.notify.mock.calls[0][1].action.run();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(2));
  expect(net.notify.mock.calls[1][0]).toBe(t("liveSession.askedChanged"));
  expect(status(door)).toBe("off");
  expect(controller.isHeld).toBe(false);
  expect(net.pending).toHaveLength(1);
});

it("a selection made while it downloads doesn't take the first Escape", async () => {
  const { door, view } = await setup();
  const node = document.body.appendChild(document.createElement("div"));
  node.className = "react-flow__node";
  view.unselectNodesAndEdges.mockImplementation(() => node.classList.remove("selected"));
  door.start(source);
  node.classList.add("selected");
  net.pending[0].resolve();
  await plays(door);
  press("Escape");
  expect(status(door)).toBe("off");
});

it("a run replaced meanwhile drops the wait", async () => {
  const { controller, door } = await setup();
  door.start(source);
  controller.updateDiagram({ ...kafka, edges: kafka.edges.slice(1) });
  expect(status(door)).toBe("off");
  expect(controller.isHeld).toBe(false);
  expect(net.notify.mock.calls.map(([text]) => text)).toEqual([t("liveSession.askedChanged")]);
  net.pending[0].resolve();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(status(door)).toBe("off");
});

it("a failed download ahead of time says nothing; asking tries again", async () => {
  const { door, preloadSlowMotion } = await setup();
  preloadSlowMotion();
  net.pending[0].reject();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(net.notify).not.toHaveBeenCalled();
  door.start(source);
  expect(net.pending).toHaveLength(2);
  net.pending[1].resolve();
  await plays(door);
});
