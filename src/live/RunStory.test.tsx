// @vitest-environment happy-dom
import { ReactFlowProvider } from "@xyflow/react";
import { act, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import data from "../examples/bad-release.json";
import type { DiagramFile, Simulation } from "../model/types";
import { loadScaling } from "../sim/scalingBridge";
import { LiveContext, type LiveUi } from "./context";
import { LiveController } from "./controller";
import { findStory } from "./followCallsClient";
import { NoteCallout } from "./NoteCallout";
import { setRecordingActive } from "./record/framing";
import { StoryList } from "./RunStory";
import type { StoryMoment, StoryRequest } from "./storyFacts";

// The worker's part, played here: what it finds is checked in ./storyFacts.test.ts.
type Answer = (moments?: StoryMoment[]) => void;
const asked: { request: StoryRequest; answer: Answer; stop: () => void }[] = [];
vi.mock("./followCallsClient", () => ({
  followSlowCalls: () => () => {},
  findStory: vi.fn((request: StoryRequest, answer: Answer) => {
    const stop = vi.fn();
    asked.push({ request, answer, stop });
    return stop;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const stops: (() => void)[] = [];
beforeAll(() => loadScaling());
beforeEach(() => {
  asked.length = 0;
  vi.mocked(findStory).mockClear();
});
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  setRecordingActive(false);
  window.history.replaceState(null, "", "/");
});

const diagram = data as unknown as DiagramFile;
const quiet: Simulation = {
  id: "quiet",
  title: "Quiet",
  scale: 1,
  durationMs: 6000,
  traffic: [{ id: "load", node: "shoppers", shape: { kind: "constant", ratePerSec: 20, durationMs: 6000 } }],
};
const moments: StoryMoment[] = [
  { atMs: 1500, kind: "status", node: "stock", status: "down" },
  { atMs: 2500, kind: "queue", node: "checkout" },
];

function mount(element: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (next: React.ReactNode) => act(() => root.render(next));
  show(element);
  stops.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return { show, get: (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`) };
}

function live() {
  const controller = new LiveController({ ...diagram, simulations: [quiet] });
  controller.selectSimulation(quiet);
  stops.push(() => controller.dispose());
  let recording = false;
  // As in Live: the recorder comes after the note and says so in an effect, after everything was drawn.
  function Recorder({ on }: { on: boolean }) {
    useEffect(() => setRecordingActive(on), [on]);
    return null;
  }
  const note = () => (
    <ReactFlowProvider>
      <LiveContext value={{ controller } as unknown as LiveUi}>
        <NoteCallout state={controller.getState()} docked />
        <Recorder on={recording} />
      </LiveContext>
    </ReactFlowProvider>
  );
  const ui = mount(note());
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  const seek = async (ms: number) => {
    controller.seek(ms);
    ui.show(note());
    await settle();
  };
  const ready = () =>
    vi.waitFor(
      async () => {
        await settle();
        expect(findStory).toHaveBeenCalled();
      },
      { timeout: 10_000 },
    );
  const record = async (on: boolean) => {
    recording = on;
    ui.show(note());
    await settle();
  };
  return { ...ui, controller, seek, settle, ready, record };
}

it("asks once the run has ended, lists the moments in order, and a line goes back to its moment", async () => {
  const { controller, get, seek, ready } = live();
  await seek(3000);
  expect(findStory).not.toHaveBeenCalled();
  await seek(6000);
  await ready();
  expect(asked[0].request.untilMs).toBe(controller.getState().run!.time);
  expect(get("live-run-story")).toBeNull();
  act(() => asked[0].answer(moments));
  expect(get("live-run-story-0")!.textContent).toMatch(/^1\.5s.*goes down$/u);
  expect(get("live-run-story-1")!.textContent).toMatch(/^2\.5s.*Work starts piling up at/u);
  expect(get("live-run-story-0")!.getAttribute("aria-label")).toMatch(/^Jump to 1\.5s: /);

  act(() => get("live-run-story-1")!.click());
  expect(controller.getState().snapshot.time).toBe(2500);
  // Away from the end there is no story, and back at the end it is there again.
  await seek(2500);
  expect(get("live-run-story")).toBeNull();
  await seek(6000);
  expect(asked).toHaveLength(2);
  act(() => asked[1].answer(moments));
  expect(get("live-run-story-1")).toBeTruthy();
});

it("shows nothing for a run with nothing to tell, and says so when it couldn't be played again", async () => {
  const { get, seek, ready } = live();
  await seek(6000);
  await ready();
  act(() => asked[0].answer([]));
  expect(get("live-run-story")).toBeNull();
  expect(get("live-run-story-failed")).toBeNull();
  act(() => asked[0].answer(undefined));
  expect(get("live-run-story-failed")).toBeTruthy();
});

it("drops the story of a run that is changed, and stops looking for it", async () => {
  const { controller, get, seek, ready } = live();
  await seek(6000);
  await ready();
  act(() => asked[0].answer(moments));
  controller.setNodeStatus("stock", "down");
  await seek(6000);
  expect(asked[0].stop).toHaveBeenCalled();
  expect(get("live-run-story")).toBeNull();
  expect(asked.length).toBeGreaterThan(1);
});

it("never looks for the story in a challenge, whose puzzle it would give away", async () => {
  window.history.replaceState(null, "", "/?tutorial=challenge-on-call");
  const { get, seek, settle } = live();
  await seek(6000);
  await settle();
  expect(get("live-run-result")).toBeTruthy();
  expect(findStory).not.toHaveBeenCalled();
  expect(get("live-run-story")).toBeNull();
});

it("stays out of a recording, and isn't looked for while one is made", async () => {
  const { get, seek, ready, record, settle } = live();
  await record(true);
  await seek(6000);
  await settle();
  expect(get("live-run-result")).toBeTruthy();
  expect(findStory).not.toHaveBeenCalled();
  await record(false);
  await ready();
  act(() => asked[0].answer(moments));
  expect(get("live-run-story")).toBeTruthy();
  await record(true);
  expect(asked[0].stop).toHaveBeenCalled();
  expect(get("live-run-story")).toBeNull();
});

it("has none in free play", async () => {
  const { controller, seek, settle } = live();
  controller.selectSimulation(null);
  await seek(6000);
  await settle();
  expect(findStory).not.toHaveBeenCalled();
});

it("shows six lines and counts the rest", () => {
  const many = Array.from({ length: 8 }, (_, i): StoryMoment => ({ atMs: i * 1000, kind: "queue", node: "checkout" }));
  const { show, get } = mount(<StoryList moments={many} diagram={diagram} jumpable={() => true} onJump={() => {}} />);
  expect(get("live-run-story-5")).toBeTruthy();
  expect(get("live-run-story-6")).toBeNull();
  expect(get("live-run-story-more")!.textContent).toBe("and 2 later moments");
  show(<StoryList moments={many.slice(0, 7)} diagram={diagram} jumpable={() => true} onJump={() => {}} />);
  expect(get("live-run-story-more")!.textContent).toBe("and 1 later moment");
  show(<StoryList moments={many.slice(0, 6)} diagram={diagram} jumpable={() => true} onJump={() => {}} />);
  expect(get("live-run-story-more")).toBeNull();
});
