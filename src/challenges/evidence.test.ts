import { beforeAll, describe, expect, it } from "vitest";
import { loadScaling } from "../sim/scalingBridge";
import { diagnoses, EVIDENCE, numbers } from "./evidence.fixture";
import { incidents } from "./incidents";
import { playIncident } from "./sealed";
import type { IncidentId } from "./types";

// The engine still shows what docs/research/on-call-practice.md says it shows, from the first second a person sees.

beforeAll(() => loadScaling());

const at = async (id: IncidentId, later = 0) => {
  const incident = incidents.find((i) => i.id === id)!;
  const diagram = incident.start();
  const played = await playIncident(incident, diagram);
  const stop = played.crossings.follow(played.controller);
  const wait = (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      played.controller.advance(1_000);
      played.controller.publish();
    }
  };
  wait(later);
  return { incident, diagram, played, wait, stop, seen: numbers(diagram, played) };
};

it.each(incidents.map((i) => [i.id, i] as const))("%s: the numbers leave one cause", async (id, incident) => {
  const { diagram, played, wait } = await at(id);
  expect(played.controller.getState().resourceError).toBeUndefined();
  for (const seconds of [0, 1, 7, 30]) {
    wait(seconds);
    expect(diagnoses(diagram, numbers(diagram, played)), EVIDENCE[id]).toEqual([
      `${incident.cause.at}: ${incident.cause.trouble}`,
    ]);
  }
});

describe("what each line of evidence says", () => {
  it(EVIDENCE["slow-pages"], async () => {
    const { seen } = await at("slow-pages");
    for (const id of ["shop", "catalogue", "stock"]) expect(seen[id].busy, id).toBeGreaterThanOrEqual(15);
    const most = (id: string) => [...seen[id].waitsFor].sort((a, b) => b[1] - a[1])[0];
    expect(most("shop")[0]).toBe("shop-catalogue");
    expect(most("shop")[1]).toBeGreaterThan(seen.shop.busy * 0.8);
    expect(most("catalogue")[0]).toBe("catalogue-stock");
    expect(most("catalogue")[1]).toBeGreaterThan(seen.catalogue.busy * 0.8);
    expect(seen.stock.waitsFor).toEqual([]);
    expect(seen.search.busy).toBeLessThan(8);
    expect(Math.abs(seen.search.rate - seen.stock.rate)).toBeLessThan(5);
    expect(Object.values(seen).every((x) => x.failed === 0)).toBe(true);
    // What the clue for a connection says: requests do get across.
    for (const id of ["visitors-shop", "shop-search", "shop-catalogue", "catalogue-stock", "catalogue-products"])
      expect(seen[id].across, id).toBeGreaterThan(100);
  });

  it(EVIDENCE["failing-checkouts"], async () => {
    const { seen } = await at("failing-checkouts");
    const failing = ["shoppers", "checkout", "payments", "fraud"].map((id) => seen[id].failed);
    expect(Math.min(...failing)).toBeGreaterThan(15);
    expect(Math.max(...failing) - Math.min(...failing)).toBeLessThanOrEqual(3);
    for (const id of ["basket", "bank", "blocklist"]) expect(seen[id].failed, id).toBe(0);
    // Nothing is slow or stuck: every request gets across, and few are in hand.
    for (const id of ["checkout", "basket", "payments", "fraud", "bank"]) expect(seen[id].busy, id).toBeLessThan(10);
    for (const id of ["shoppers-checkout", "checkout-payments", "payments-fraud"])
      expect(seen[id].across, id).toBeGreaterThan(100);
  });

  it(EVIDENCE["stuck-bookings"], async () => {
    const { seen, wait, played, diagram } = await at("stuck-bookings");
    expect(seen.booking).toMatchObject({ busy: 40, rate: 0, waitsFor: [["booking-rooms", 40]] });
    expect(seen.rooms.busy).toBeLessThan(5);
    expect(seen.rooms.rate).toBeGreaterThan(5);
    expect(seen["office-rooms"].across).toBeGreaterThan(50);
    expect(seen["booking-rooms"]).toMatchObject({ out: 40, across: 0 });
    // Prices has nothing to do, and the guests' requests do reach Booking.
    expect(seen.prices).toMatchObject({ busy: 0, rate: 0 });
    expect(seen["booking-prices"]).toMatchObject({ out: 0, across: 0 });
    expect(seen["guests-booking"].across).toBeGreaterThan(100);
    // What was lost in the moment of the cut is out of every count: it would point at Rooms.
    expect(Object.values(seen).every((x) => x.failed === 0)).toBe(true);
    wait(10);
    expect(numbers(diagram, played).booking.line).toBeGreaterThan(seen.booking.line + 100);
  });
});

it("in two cases the component that looks worst isn't the cause", async () => {
  const worst = async (id: IncidentId) => {
    const { seen, diagram } = await at(id);
    return diagram.nodes
      .filter((n) => !n.stencil.startsWith("client."))
      .sort((a, b) => seen[b.id].busy + seen[b.id].line - seen[a.id].busy - seen[a.id].line)[0].id;
  };
  expect(await worst("stuck-bookings")).toBe("booking");
  expect(["shop", "catalogue"]).toContain(await worst("slow-pages"));
});
