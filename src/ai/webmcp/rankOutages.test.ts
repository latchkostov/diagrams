import { beforeEach, expect, it, vi } from "vitest";
import type { EditorApi } from "../../editor/types";
import type { OutageEvents } from "../../checks/outageClient";
import { shop } from "../../test/reportSource";
import type { DiagramFile } from "../../model/types";
import { sweepOutages } from "../../checks/outageSweep";
import { toModelContextTool } from "./adapter";
import { buildTools, LIVE_TOOLS, type WebMcpHost } from "./tools";

// rank_outages waits for outages to play. As with check_diagram, before anything about the diagram goes back everything
// checked at the start is checked again. The sweep is the real one, run here when the test lets it.

const play = vi.hoisted(() => ({ go: undefined as (() => void) | undefined, stopped: 0 }));
vi.mock("../../checks/outageClient", () => ({
  playOutages: (diagram: DiagramFile, on: OutageEvents, options: object) => {
    let over = false;
    play.go = () => {
      const sweep = sweepOutages(diagram, { ...options, wallMs: Infinity });
      for (let step = sweep.next(); !over; step = sweep.next()) {
        if (step.done) return on.end(step.value);
        if (step.value.kind === "plan") on.plan(step.value.plan);
        if (step.value.kind === "outcome") on.outcome(step.value.outcome);
      }
    };
    return () => {
      over = true;
      play.stopped++;
    };
  },
}));
beforeEach(() => {
  play.go = undefined;
  play.stopped = 0;
});

function setup() {
  const state = { allowed: true, doc: "doc-1", diagram: shop() };
  const editor = { getDiagram: () => state.diagram } as unknown as EditorApi;
  const host: WebMcpHost = {
    getEditor: () => editor,
    canUseAi: () => state.allowed,
    documentId: () => state.doc,
    onApplied: vi.fn(),
    newDiagram: vi.fn(async () => editor),
    shareLink: vi.fn(async () => ({ url: "", length: 0 })),
  };
  const tool = toModelContextTool(buildTools(host, LIVE_TOOLS).find((t) => t.name === "rank_outages")!);
  const call = (input: object = {}, signal?: AbortSignal) => {
    const reply = tool.execute(input as Record<string, unknown>, signal ? { signal } : undefined);
    return vi.waitFor(() => expect(play.go).toBeTruthy()).then(() => ({ reply }));
  };
  return { state, tool, call, host };
}

it("ranks the outages of the open diagram, the same text each time, and changes nothing", async () => {
  const texts = [];
  for (let i = 0; i < 2; i++) {
    const { call, host } = setup();
    const { reply } = await call();
    play.go!();
    const { content, isError } = await reply;
    expect(isError).toBeUndefined();
    texts.push(content[0].text);
    expect(host.onApplied).not.toHaveBeenCalled();
    play.go = undefined;
  }
  expect(texts[1]).toBe(texts[0]);
  const report = JSON.parse(texts[0]);
  expect(report).toMatchObject({ complete: true, summary: "Took down 2 components, one at a time." });
  expect(report.components[0]).toMatchObject({ id: expect.stringMatching(/^(api|db)$/), missingPercent: 100 });
});

it("says nothing about the diagram when it became private, another one opened, or the call was cancelled", async () => {
  for (const change of ["private", "document", "cancel"] as const) {
    const { state, call } = setup();
    const controller = new AbortController();
    const { reply } = await call({}, controller.signal);
    if (change === "private") state.allowed = false;
    if (change === "document") state.doc = "doc-2";
    if (change === "cancel") controller.abort();
    if (change !== "cancel") play.go!();
    const { content, isError } = await reply;
    expect(isError, change).toBe(true);
    expect(content[0].text, change).not.toMatch(/Orders|api/);
    play.go = undefined;
  }
  expect(play.stopped).toBe(1);
});

it("says when the diagram changed meanwhile, and refuses input it doesn't know", async () => {
  const { state, call, tool } = setup();
  const { reply } = await call({ target: "Orders API" });
  state.diagram = { ...state.diagram, nodes: state.diagram.nodes.map((n) => ({ ...n, props: { replicas: 5 } })) };
  play.go!();
  const report = JSON.parse((await reply).content[0].text);
  expect(report).toMatchObject({ summary: "Only “Orders API” was tried.", complete: false });
  expect(report.changed).toBe("The diagram changed while this played: this is about it as it was.");
  expect((await tool.execute({ targets: ["api"] })).isError).toBe(true);
});
