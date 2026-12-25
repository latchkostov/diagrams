import { beforeEach, expect, it, vi } from "vitest";
import type { playOutages } from "../checks/outageClient";
import { outagesOf, shop } from "../test/reportSource";
import type { Assumed } from "./work";
import { ReportWork } from "./work";
import { reportWorkers } from "./workers";

// The outages as the dialog plays them, with only their worker made up: what counts as an answer, and what as a failure
// that can be tried again.

type Events = Parameters<typeof playOutages>[1];
const play = vi.hoisted(() => ({ outages: (_: Events) => {} }));
vi.mock("../checks/outageClient", () => ({
  playOutages: (_: unknown, on: Events) => (queueMicrotask(() => play.outages(on)), () => {}),
}));

const diagram = shop();
const assumed: Assumed = { traffic: null, workload: [diagram, { id: "", title: "", traffic: [] }] };
const found = outagesOf(diagram);
if (found.status !== "done") throw new Error("nothing was tried");
const run = () => {
  const work = new ReportWork(reportWorkers(diagram, () => true));
  work.want(["outages"], assumed);
  return work;
};
const outages = (work: ReportWork) => work.get().outages;

beforeEach(() => {
  play.outages = (on) => on.end("failed");
});

it("fails, and can be tried again, when the outages couldn't be played", async () => {
  const work = run();
  await vi.waitFor(() => expect(outages(work)).toEqual({ status: "failed" }));
  play.outages = (on) => {
    on.plan(found.plan);
    for (const outcome of found.outcomes) on.outcome(outcome);
    on.end("complete");
  };
  work.retry("outages");
  await vi.waitFor(() => expect(outages(work)).toMatchObject({ status: "done", value: { status: "done" } }));
});

it("fails when they broke off halfway, and says why a browser can't play them", async () => {
  play.outages = (on) => {
    on.plan(found.plan);
    on.outcome(found.outcomes[0]);
    on.end("failed");
  };
  const half = run();
  await vi.waitFor(() => expect(outages(half)).toEqual({ status: "failed" }));
  play.outages = (on) => on.end("unsupported");
  const never = run();
  await vi.waitFor(() =>
    expect(outages(never)).toEqual({
      status: "failed",
      why: "This browser can't play the outages in the background.",
    }),
  );
});

it("takes no traffic, or a ranking cut short by time, for the answer it is", async () => {
  play.outages = (on) => on.end("traffic");
  const none = run();
  await vi.waitFor(() => expect(outages(none)).toMatchObject({ status: "done", value: { why: "traffic" } }));
  play.outages = (on) => {
    on.plan(found.plan);
    on.outcome(found.outcomes[0]);
    on.end("time");
  };
  const late = run();
  await vi.waitFor(() => expect(outages(late)).toMatchObject({ status: "done", value: { early: "time" } }));
});
