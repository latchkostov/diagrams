import { describe, expect, it } from "vitest";
import type { Fault } from "../../model/faults";
import type { DiagramFile } from "../../model/types";
import type { nodeProblems, Problem, ProblemKey } from "../../live/problems";
import type { NodeSimState } from "../../sim/types";
import { toFlow } from "../convert";
import { createProjection } from "./project";
import { insides, TroubleInside } from "./trouble";

const shop: DiagramFile = {
  format: "diagrams/v1",
  title: "Shop",
  groups: [
    { id: "orders", label: "Orders", x: 0, y: 0, width: 2000, height: 500 },
    { id: "pay", label: "Payments", group: "orders", x: 800, y: 80, width: 1100, height: 300 },
    { id: "mail", label: "Mail", x: 2300, y: 0, width: 700, height: 500 },
  ],
  nodes: [
    { id: "api", stencil: "service.node", label: "API", x: 100, y: 200, group: "orders" },
    { id: "bank", stencil: "service.node", label: "Bank", x: 900, y: 200, group: "pay" },
    { id: "books", stencil: "postgres", label: "Books", x: 1500, y: 200, group: "pay" },
    { id: "sender", stencil: "service.node", label: "Sender", x: 2400, y: 100, group: "mail" },
  ],
  edges: [],
};
const { nodes } = toFlow(shop);
const inside = insides(nodes, createProjection()(nodes, [], new Set(["orders", "mail"]))!);

type Now = Partial<NodeSimState> & { wrong?: ProblemKey[] };
/** One look at the run: what's given is about these components, the rest are fine and do 10 messages a second. */
const look = (
  seen: TroubleInside,
  time: number,
  now: Record<string, Now> = {},
  faults: Fault[] = [],
  run = "run",
  cards = inside,
) => {
  const nodes = Object.fromEntries(
    shop.nodes.map((n) => [n.id, { status: "up", role: "processor", throughput: 10, ...now[n.id] } as NodeSimState]),
  );
  const problems: typeof nodeProblems = (n: Now) => (n.wrong ?? []).map((key): Problem => ({ key, count: 1 }));
  return seen.read({ time, nodes, faults }, cards, problems, run);
};
const said = (all: ReturnType<typeof look>, card = "orders") => {
  const trouble = all.get(card);
  return trouble && `${trouble.text}${trouble.more ? ` +${trouble.more}` : ""}`;
};
const down = { status: "down" } as const;

describe("trouble inside a card", () => {
  it("says nothing while everything is fine", () => {
    expect(look(new TroubleInside(), 20_000).size).toBe(0);
  });

  it("names the worst first, and counts the others", () => {
    const all = look(new TroubleInside(), 20_000, {
      api: { wrong: ["lag"] },
      bank: { wrong: ["loss"] },
      books: down,
      sender: { status: "paused" },
    });
    expect(all.get("orders")).toEqual({
      bad: true,
      text: "Books is down",
      more: 2,
      all: "Books is down\nBank is losing messages\nAPI is falling behind",
      tally: "2 failing · 1 stressed",
      itself: false,
    });
    expect(all.get("mail")).toMatchObject({ bad: false, text: "Sender is paused", more: 0, tally: "1 stressed" });
  });

  it("keeps equally bad ones in the diagram's order", () => {
    const seen = new TroubleInside();
    expect(said(look(seen, 1_000, { books: down }))).toBe("Books is down");
    expect(said(look(seen, 2_000, { books: down, bank: down }))).toBe("Bank is down +1");
    expect(said(look(seen, 3_000, { books: down, bank: down }))).toBe("Bank is down +1");
  });

  it("speaks of a boundary that was taken down, not of each thing in it", () => {
    const pay: Fault = { kind: "boundary", boundary: "pay", down: true };
    expect(said(look(new TroubleInside(), 1_000, { bank: down, books: down }, [pay]))).toBe("Payments is down");
    // The card's own boundary, or one around it: it's the card that is down.
    const own: Fault = { kind: "boundary", boundary: "orders", down: true };
    const seen = new TroubleInside();
    const all = look(seen, 1_000, { api: down, bank: down, books: down }, [own]);
    expect(all.get("orders")).toMatchObject({ text: "Orders is down", more: 0, itself: true });
    expect(said(look(seen, 2_000))).toBe("Orders is recovering");
  });

  it("recovers until the counts have let go of the outage, then says what is still wrong", () => {
    const seen = new TroubleInside();
    look(seen, 5_000, { bank: down });
    const after: Record<string, Now> = { bank: { wrong: ["loss"] } };
    expect(look(seen, 5_100, after).get("orders")).toMatchObject({ bad: false, text: "Bank is recovering" });
    expect(said(look(seen, 16_900, after))).toBe("Bank is recovering");
    expect(said(look(seen, 17_100, after))).toBe("Bank is losing messages");
    expect(said(look(seen, 17_200))).toBe("Bank is losing messages");
    expect(said(look(seen, 19_200))).toBeUndefined();
  });

  it("stops recovering when its time is up, not two seconds later", () => {
    const seen = new TroubleInside();
    look(seen, 5_000, { bank: down });
    expect(said(look(seen, 16_900))).toBe("Bank is recovering");
    expect(said(look(seen, 17_000))).toBeUndefined();
  });

  it("remembers an outage from before its boundary was collapsed", () => {
    const seen = new TroubleInside();
    const open = insides(nodes, createProjection()(nodes, [], new Set(["mail"]))!);
    const pay: Fault = { kind: "boundary", boundary: "pay", down: true };
    look(seen, 5_000, { bank: down, books: down, api: down }, [pay], "run", open);
    const after: Record<string, Now> = { bank: { wrong: ["loss"] }, books: { wrong: ["loss"] } };
    expect(look(seen, 6_000, after, [], "run", open).size).toBe(0);
    expect(look(seen, 7_000, after).get("orders")).toMatchObject({
      bad: false,
      all: "API is recovering\nPayments is recovering",
    });
  });

  it("doesn't flicker: worse shows at once, better waits two seconds", () => {
    const seen = new TroubleInside();
    const words = [0, 100, 200, 300, 400, 500].map((ms, i) =>
      said(look(seen, 20_000 + ms, i % 2 ? {} : { api: { wrong: ["lag"] } })),
    );
    expect(new Set(words)).toEqual(new Set(["API is falling behind"]));
    expect(said(look(seen, 20_600, { api: { wrong: ["loss"] } }))).toBe("API is losing messages");
    expect(said(look(seen, 20_700, { api: { wrong: ["lag"] } }))).toBe("API is losing messages");
    expect(said(look(seen, 22_700, { api: { wrong: ["lag"] } }))).toBe("API is falling behind");
  });

  it("what a person does shows at once", () => {
    const seen = new TroubleInside();
    expect(said(look(seen, 1_000, { api: { status: "paused" } }))).toBe("API is paused");
    expect(said(look(seen, 1_000))).toBeUndefined();
    expect(said(look(seen, 1_000, { api: down }))).toBe("API is down");
    expect(said(look(seen, 1_000))).toBe("API is recovering");
    // Also over something worse that was just there.
    expect(said(look(seen, 30_000, { api: { wrong: ["loss"] } }))).toBe("API is losing messages");
    expect(said(look(seen, 30_000, { api: { wrong: ["loss"], status: "paused" } }))).toBe("API is paused");
  });

  it("says each thing Live finds wrong, as red as the zoomed-out tile does", () => {
    const at = (...wrong: ProblemKey[]) => {
      const trouble = look(new TroubleInside(), 20_000, { api: { wrong } }).get("orders")!;
      return [trouble.text, trouble.bad];
    };
    expect(at("loss")).toEqual(["API is losing messages", true]);
    for (const key of ["failed", "timeout"] as const) expect(at(key)).toEqual(["API is failing", true]);
    for (const key of ["rejected", "shed"] as const) expect(at(key)).toEqual(["API is turning requests away", true]);
    for (const key of ["lag", "unread", "waiting"] as const) expect(at(key)).toEqual(["API is falling behind", false]);
    for (const key of ["threads", "retry", "failover"] as const)
      expect(at(key)).toEqual(["API needs attention", false]);
    // The worst, whatever order they come in.
    expect(at("threads", "waiting", "shed")).toEqual(["API is turning requests away", true]);
  });

  it("asks what's wrong only where nothing else says it already", () => {
    const seen = new TroubleInside();
    const nodes = (bank: object) =>
      Object.fromEntries(shop.nodes.map((n) => [n.id, { status: "up", ...(n.id === "bank" ? bank : {}) }])) as never;
    const asked: string[] = [];
    const read = (time: number, bank: object) => {
      asked.length = 0;
      const ids = nodes(bank) as Record<string, NodeSimState>;
      seen.read({ time, nodes: ids }, inside, (n) => (asked.push(Object.keys(ids).find((id) => ids[id] === n)!), []));
      return asked;
    };
    expect(read(1_000, down)).toEqual(["api", "books", "sender"]);
    expect(read(2_000, {})).toEqual(["api", "books", "sender"]);
    expect(read(30_000, {})).toEqual(["api", "bank", "books", "sender"]);
  });

  it("forgets what it saw when the run jumps or starts over", () => {
    const seen = new TroubleInside();
    look(seen, 5_000, { api: down });
    expect(said(look(seen, 5_100, {}, [], "after a seek"))).toBeUndefined();
    look(seen, 6_000, { api: down }, [], "after a seek");
    expect(said(look(seen, 100, {}, [], "after a seek"))).toBeUndefined();
  });
});
