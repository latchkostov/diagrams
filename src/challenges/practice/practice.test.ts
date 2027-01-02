import { describe, expect, it, vi } from "vitest";
import type { DiagramFile, DiagramNode } from "../../model/types";
import { findOffers } from "./client";
import { causes, hurts, type Picture, type Tried } from "./choose";
import { changesIn, offersIn, type Offer } from "./offer";
import { storyOf } from "./story";
import { allFaults, causeOf, type PracticeFault } from "./run";
import type { StoryMoment } from "../../live/storyFacts";
import { createPractice, pickOffer } from "./session";

const node = (id: string, stencil = "service") => ({ id, stencil, label: id }) as DiagramNode;
/** web → api → db, and api → mail as messages. */
const diagram = {
  version: 1,
  title: "Shop",
  nodes: [node("web", "web-client"), node("api"), node("db", "postgres"), node("mail")],
  edges: [
    { id: "web-api", from: "web", to: "api", kind: "sync" },
    { id: "api-db", from: "api", to: "db", kind: "sync" },
  ],
} as unknown as DiagramFile;
const down = (id: string): PracticeFault => ({ kind: "node", node: id, down: true });
const slow = (id: string): PracticeFault => ({ kind: "slow", node: id, factor: 5 });
const cut = (id: string): PracticeFault => ({ kind: "link", edge: id, cut: true });

const healthy: Picture = {
  web: { rate: 20 },
  api: { rate: 20, busy: 2, "waiting-api-db": 1, time: 50, failed: 0 },
  db: { rate: 20, busy: 1 },
  mail: {},
  "web-api": { across: 200, out: 2 },
  "api-db": { across: 200, out: 1, failed: 0 },
};
const picture = (change: Picture): Picture =>
  Object.fromEntries(Object.entries(healthy).map(([id, n]) => [id, { ...n, ...change[id] }]));

describe("what the numbers leave as the cause", () => {
  it("is nothing when nothing is wrong", () => expect(causes(diagram, healthy, healthy)).toEqual([]));

  it("is a component that gets requests and handles none", () =>
    expect(
      causes(diagram, picture({ db: { rate: 0, busy: 0 }, "api-db": { across: 200, out: 40, failed: 0 } }), healthy),
    ).toEqual([down("db")]));

  it("is the one with work piled up that waits for nobody, and not who waits for it", () =>
    expect(causes(diagram, picture({ api: { busy: 40, "waiting-api-db": 38 }, db: { busy: 38 } }), healthy)).toEqual([
      slow("db"),
    ]));

  it("is a connection that nothing gets across while the sender works", () =>
    expect(
      causes(diagram, picture({ db: { rate: 0, busy: 0 }, "api-db": { across: 0, out: 40, failed: 3 } }), healthy),
    ).toEqual([cut("api-db")]));

  it("is nobody who always has that much to do", () => {
    const busy = picture({ mail: { busy: 30, line: 90 } });
    expect(causes(diagram, busy, busy)).toEqual([]);
    expect(causes(diagram, picture({ mail: { busy: 30, line: 90 }, db: { line: 40 } }), busy)).toEqual([slow("db")]);
  });

  it("is more than one when it can't be told", () =>
    expect(causes(diagram, picture({ db: { busy: 30 }, mail: { busy: 30 } }), healthy)).toHaveLength(2));
});

describe("whether a caller notices", () => {
  const after = (change: Picture) => hurts(diagram, slow("db"), healthy, picture(change));
  it.each<[string, Picture, boolean]>([
    ["calls that fail", { api: { failed: 20 } }, true],
    ["a few that fail", { api: { failed: 5 } }, false],
    ["answers twice as late", { api: { time: 160 } }, true],
    ["twice as late, and still nothing anyone notices", { api: { time: 110 } }, false],
    ["half as many handled while calls wait", { api: { rate: 9 }, "api-db": { out: 30 } }, true],
    ["somebody who only has less to do", { mail: { rate: 0 } }, false],
  ])("%s", (_, change, noticed) => expect(after(change)).toBe(noticed));
});

const tried = (fault: PracticeFault, leaves = [fault], fits = true): Tried => ({
  fault,
  leaves,
  ...(fits && { fits: { before: healthy, after: healthy } }),
});

it("leaves out what another fault can be taken for, offered or not", () => {
  const offers = offersIn(diagram, [tried(down("db")), tried(slow("api")), tried(cut("api-db"), [slow("api")], false)]);
  expect(offers.map((o) => o.fault)).toEqual([down("db")]);
});

describe("a place that is called like another", () => {
  const faults = [down("db"), down("api"), cut("api-db"), cut("web-api")];
  const offered = (d: DiagramFile) =>
    offersIn(
      d,
      faults.map((f) => tried(f)),
    ).map((o) => o.fault);
  it("is offered when its name is its own", () => expect(offered(diagram)).toEqual(faults));

  it("isn't, for two connections between the same two components", () => {
    const edges = [...diagram.edges, { ...diagram.edges[1], id: "api-db-2", label: "writes" }];
    expect(offered({ ...diagram, edges })).toEqual([down("db"), down("api"), cut("web-api")]);
  });

  it("isn't, for two components with one name, nor are connections that then read the same", () => {
    const nodes = [...diagram.nodes, { ...node("db2", "postgres"), label: " DB" }];
    const edges = [...diagram.edges, { ...diagram.edges[1], id: "api-db2", to: "db2" }];
    expect(offered({ ...diagram, nodes, edges })).toEqual([down("api"), cut("web-api")]);
  });
});

describe("what happened, in order", () => {
  const queue = (atMs: number, id: string): StoryMoment => ({ atMs, kind: "queue", node: id });
  const own = { atMs: 10_000, kind: "slow", node: "db", factor: 5 };
  it("begins with what was done, and leaves out what came before it", () =>
    expect(storyOf(slow("db"), [queue(240, "mail"), own as StoryMoment, queue(14_000, "api")], [])).toEqual([
      own,
      queue(14_000, "api"),
    ]));
  it("leaves out what happens without the outage too, whenever that is", () =>
    expect(storyOf(slow("db"), [queue(12_000, "mail"), queue(14_000, "api")], [queue(19_000, "mail")])).toEqual([
      own,
      queue(14_000, "api"),
    ]));
});

it("lists the first clear change of each component, and nothing that only moved a little", () => {
  const after = picture({ web: { rate: 19 }, api: { rate: 20, failed: 30, time: 900 }, db: { rate: 0 } });
  expect(changesIn(diagram, { fault: slow("db"), before: healthy, after })).toEqual([
    { id: "api", key: "failed", before: 0, after: 30, source: false },
    { id: "db", key: "rate", before: 20, after: 0, source: false },
  ]);
});

const offer = (fault: PracticeFault): Offer => ({ fault, before: healthy, after: healthy });

describe("one practice", () => {
  const answered = (fault: PracticeFault, at: string, trouble: "slow" | "cut") => {
    const practice = createPractice(offer(fault));
    practice.look(at);
    practice.say(trouble);
    practice.answer();
    return practice.getSnapshot().end;
  };
  it("is over with one answer, right or not", () => {
    expect(answered(down("db"), "db", "cut")).toBe("found");
    expect(answered(cut("api-db"), "api-db", "cut")).toBe("found");
    expect(answered(slow("db"), "db", "cut")).toBe("place");
    expect(answered(slow("db"), "api", "slow")).toBe("wrong");
  });
  it("asks for the half that's missing, and takes the first answer only", () => {
    const practice = createPractice(offer(slow("db")));
    practice.answer();
    expect(practice.getSnapshot()).toMatchObject({ missing: "place" });
    practice.look("db");
    practice.answer();
    expect(practice.getSnapshot()).toMatchObject({ missing: "trouble" });
    practice.say("slow");
    practice.answer();
    practice.look("api");
    practice.answer();
    expect(practice.getSnapshot().end).toBe("found");
  });
  it("tells nothing of the fault in what the panel is given", () => {
    const practice = createPractice(offer(slow("db")));
    practice.look("api");
    expect(JSON.stringify(practice.getSnapshot())).toBe('{"looking":"api"}');
  });
});

it("picks each one once before any comes again, and never the same twice in a row", () => {
  const offers = [down("db"), slow("db"), cut("api-db")].map(offer);
  for (const random of [() => 0, () => 0.5, () => 0.999]) {
    const had: Offer[] = [];
    for (let i = 0; i < 3; i++) had.push(pickOffer(offers, had, random));
    expect(new Set(had).size).toBe(3);
    expect(pickOffer(offers, had, random)).not.toBe(had.at(-1));
  }
  expect(pickOffer(offers.slice(0, 1), offers.slice(0, 1))).toBe(offers[0]);
});

it("names a component that is down and a cut connection with the same words: nothing gets through", () => {
  expect(causeOf(down("db"))).toEqual({ at: "db", trouble: "cut" });
  expect(causeOf(cut("api-db"))).toEqual({ at: "api-db", trouble: "cut" });
});

describe("finding them in workers", () => {
  class FakeWorker {
    onmessage?: (e: { data: unknown }) => void;
    onerror?: (e: { preventDefault(): void }) => void;
    terminate = vi.fn();
    postMessage = vi.fn();
  }
  const start = (workers: number, wallMs = 1_000) => {
    const made: FakeWorker[] = [];
    const done = vi.fn();
    const create = () => {
      made.push(new FakeWorker());
      return made.at(-1) as unknown as Worker;
    };
    const stop = findOffers(diagram, done, { create, workers, wallMs });
    return { made, done, stop };
  };
  it("waits for every share, as one may rule out what another found", () => {
    const { made, done } = start(2);
    made[0].onmessage!({ data: [tried(down("db"))] });
    expect(done).not.toHaveBeenCalled();
    made[1].onmessage!({ data: [tried(slow("api"), [down("db")], false)] });
    expect(done).toHaveBeenCalledExactlyOnceWith([]);
    expect(made.every((w) => w.terminate.mock.calls.length)).toBe(true);
  });
  it("says how far it is, all shares together", () => {
    const onProgress = vi.fn();
    const made: FakeWorker[] = [];
    const create = () => {
      made.push(new FakeWorker());
      return made.at(-1) as unknown as Worker;
    };
    const done = vi.fn();
    findOffers(diagram, done, { create, workers: 2, wallMs: 1_000, onProgress });
    made[0].onmessage!({ data: 2 });
    made[1].onmessage!({ data: 1 });
    expect(onProgress.mock.calls).toEqual([
      [2, allFaults(diagram).length],
      [3, allFaults(diagram).length],
    ]);
    expect(done).not.toHaveBeenCalled();
    made[0].onerror!({ preventDefault: () => {} });
  });
  it("offers nothing when a share fails or takes too long", () => {
    vi.useFakeTimers();
    const failed = start(2);
    failed.made[1].onerror!({ preventDefault: () => {} });
    failed.made[0].onmessage!({ data: [tried(down("db"))] });
    expect(failed.done).toHaveBeenCalledExactlyOnceWith(undefined);
    const late = start(1);
    vi.advanceTimersByTime(1_000);
    expect(late.done).toHaveBeenCalledExactlyOnceWith(undefined);
    vi.useRealTimers();
  });
  it("says nothing once it's stopped", () => {
    const { made, done, stop } = start(1);
    stop();
    made[0].onmessage!({ data: [] });
    expect(made[0].terminate).toHaveBeenCalled();
    expect(done).not.toHaveBeenCalled();
  });
});
