import type { LiveState } from "../live/controller";
import type { DiagramFile } from "../model/types";
import { suspects } from "./incident";
import { readings } from "./readings";
import type { Played } from "./sealed";
import type { IncidentId } from "./types";

// What the panel shows at every component and connection, and what follows from it. For tests: nothing in the app
// reasons about an incident.

/** What you see, what it rules out, and the cause: docs/research/on-call-practice.md has the same lines. */
export const EVIDENCE: Record<IncidentId, string> = {
  "slow-pages":
    "Shop, Catalogue and Stock all have many requests in hand, and nothing fails. Shop's wait for Catalogue and Catalogue's for Stock, which rules those two out; Stock waits for nobody. Search gets the same traffic and has three in hand. So Stock is slow.",
  "failing-checkouts":
    "Shoppers, Checkout, Payments and Fraud check fail equally often. Each of the first three asks the next, so they only pass it on. What Fraud check asks never fails, and neither do Basket and Bank. So the errors begin at Fraud check.",
  "stuck-bookings":
    "All of Booking's requests in hand wait for Rooms and its line grows, so it looks worst. Rooms answers Back office without trouble and is almost idle, which rules Rooms out. Requests wait on Booking → Rooms, and none got across. So the connection is cut.",
};

export function numbers(
  diagram: DiagramFile,
  { controller, crossings }: Played,
  state: LiveState = controller.getState(),
) {
  const { components, connections } = suspects(diagram);
  const count = (text = "0") => parseFloat(text) * (text.includes("k") ? 1_000 : 1);
  return Object.fromEntries(
    [...components, ...connections].map(({ id }) => {
      const rows = readings(diagram, state, crossings, id);
      const value = (key: string) => count(rows.find((r) => r.key === key)?.value);
      return [
        id,
        {
          busy: value("busy"),
          out: value("out"),
          line: value("line"),
          rate: value("rate"),
          failed: value("failed"),
          across: value("across"),
          // By the connection they wait on.
          waitsFor: rows
            .filter((r) => r.key.startsWith("waiting-"))
            .map((r) => [r.key.slice(8), count(r.value)] as const),
        },
      ];
    }),
  );
}
export type Numbers = ReturnType<typeof numbers>;

/** Everything the numbers allow as a cause, by the three ways of reasoning the hints teach. */
export function diagnoses(diagram: DiagramFile, seen: Numbers): string[] {
  const sources = new Set(diagram.nodes.filter((n) => n.stencil.startsWith("client.")).map((n) => n.id));
  const asks = (id: string) => diagram.edges.filter((e) => e.from === id);
  const components = diagram.nodes.filter((n) => !sources.has(n.id)).map((n) => n.id);
  return [
    // Many requests in hand, and waiting for nobody.
    ...components.filter((id) => seen[id].busy >= 10 && !seen[id].waitsFor.length).map((id) => `${id}: slow`),
    // It fails, and nothing it asks does.
    ...components
      .filter((id) => seen[id].failed > 0 && asks(id).every((e) => seen[e.id].failed === 0))
      .map((id) => `${id}: errors`),
    // Requests wait for an answer, and none got across in ten seconds.
    ...diagram.edges.filter((e) => seen[e.id].out > 0 && seen[e.id].across === 0).map((e) => `${e.id}: cut`),
  ];
}
