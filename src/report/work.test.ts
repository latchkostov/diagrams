import { expect, it, vi } from "vitest";
import { ReportFailure, ReportWork, type Assumed, type JobId, type Workers } from "./work";
import type { OptionalSection } from "./document";

/** Workers that wait to be told: each start is kept with its way to end. */
function stage() {
  const started: {
    id: JobId;
    signal: AbortSignal;
    assumed: Assumed;
    progress: (d: number, t?: number) => void;
    done: (v?: unknown) => void;
    fail: (e: unknown) => void;
  }[] = [];
  const worker = (id: JobId) => (signal: AbortSignal, progress: never, assumed: Assumed) =>
    new Promise((done, fail) => started.push({ id, signal, progress, assumed, done, fail }));
  const ids: JobId[] = ["picture", "checks", "headroom", "simulations", "outages"];
  const work = new ReportWork(Object.fromEntries(ids.map((id) => [id, worker(id)])) as unknown as Workers);
  return { work, started, last: () => started.at(-1)!, order: () => started.map((s) => s.id) };
}
const own: Assumed = { traffic: null, workload: [] as never };
const rush: Assumed = { traffic: "rush", workload: [] as never };
const ALL: OptionalSection[] = ["picture", "components", "capacity", "simulations", "outages", "checks", "cost"];
const settle = () => new Promise((r) => setTimeout(r));

it("does one piece at a time, the quick ones first", async () => {
  const { work, last, order } = stage();
  work.want(ALL, own);
  for (const id of ["picture", "checks", "headroom", "simulations", "outages"]) {
    expect(last().id).toBe(id);
    expect(Object.values(work.get()).filter((j) => j.status === "running")).toHaveLength(1);
    last().done(id);
    await settle();
  }
  expect(order()).toHaveLength(5);
  expect(Object.values(work.get()).every((j) => j.status === "done")).toBe(true);
});

it("does only what the ticked sections need", () => {
  const { work, order } = stage();
  work.want(["components", "cost"], own);
  expect(order()).toEqual([]);
  work.want(["components", "outages"], own);
  expect(order()).toEqual(["outages"]);
});

it("stops a piece that's unticked, hears no more from it, and starts it again when it's ticked", async () => {
  const { work, started, order } = stage();
  work.want(["simulations", "outages"], own);
  work.want(["outages"], own);
  expect(started[0].signal.aborted).toBe(true);
  expect(work.get().simulations.status).toBe("idle");
  expect(order()).toEqual(["simulations", "outages"]);
  started[0].progress(3, 4);
  started[0].fail(new Error("stopped"));
  await settle();
  expect(work.get().simulations.status).toBe("idle");
  expect(work.get().outages.status).toBe("running");
  work.want(["simulations", "outages"], own);
  started[1].done("ok");
  await settle();
  expect(order()).toEqual(["simulations", "outages", "simulations"]);
});

it("keeps what's done while its section is unticked", async () => {
  const { work, last, order } = stage();
  work.want(["checks"], own);
  last().done("r");
  await settle();
  work.want([], own);
  work.want(["checks"], own);
  expect(order()).toEqual(["checks"]);
});

it("works out only capacity and outages again for other traffic, and remembers both", async () => {
  const { work, started, last, order } = stage();
  work.want(ALL, own);
  for (let i = 0; i < 5; i++) {
    last().done(`own ${last().id}`);
    await settle();
  }
  work.want(ALL, rush);
  expect(work.get().simulations.status).toBe("done");
  expect(work.get().outages.status).toBe("idle");
  expect(order().slice(5)).toEqual(["headroom"]);
  expect(last().assumed).toBe(rush);
  last().done("rush headroom");
  await settle();
  // Back before the outages are done: they stop, and the first answers are there at once.
  work.want(ALL, own);
  expect(started[6].signal.aborted).toBe(true);
  expect(work.get().outages).toEqual({ status: "done", value: "own outages" });
  expect(work.get().headroom).toEqual({ status: "done", value: "own headroom" });
  work.want(ALL, rush);
  expect(work.get().headroom).toEqual({ status: "done", value: "rush headroom" });
  expect(order().slice(5)).toEqual(["headroom", "outages", "outages"]);
});

it("goes on after a failure, says why only in words meant for people, and tries again when asked", async () => {
  const { work, last, order } = stage();
  work.want(["picture", "checks"], own);
  last().fail(new Error("secret internals of Orders API"));
  await settle();
  expect(work.get().picture).toEqual({ status: "failed" });
  expect(last().id).toBe("checks");
  last().fail(new ReportFailure("It took too long"));
  await settle();
  expect(work.get().checks).toEqual({ status: "failed", why: "It took too long" });
  work.retry("picture");
  expect(order()).toEqual(["picture", "checks", "picture"]);
  expect(work.get().picture.status).toBe("running");
});

it("tells its listeners about progress, and stops everything when it's closed", () => {
  const { work, last, order } = stage();
  const heard = vi.fn();
  work.subscribe(heard);
  work.want(["outages", "simulations"], own);
  last().progress(2, 5);
  expect(work.get().simulations).toEqual({ status: "running", done: 2, total: 5 });
  expect(heard).toHaveBeenCalled();
  work.stop();
  expect(last().signal.aborted).toBe(true);
  expect(order()).toEqual(["simulations"]);
});
