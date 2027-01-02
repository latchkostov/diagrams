import { beforeAll, describe, expect, it } from "vitest";
import { surfaceCatalogs } from "../../i18n/surfaces";
import { shopAfter, shopBefore } from "../../lab/compareFixture";
import { compareRunsStates } from "../../lab/compareRunsFixture";
import { literal } from "../exportText";
import { trafficsOf, type Traffic, type Versions } from "./plan";
import { tableOf } from "./table";
import { namesIn, reportOf, runsMarkdown } from "./words";

const versions: Versions = { older: shopBefore, newer: shopAfter };
const plain = (s: string) => s.replace(/[\u2066-\u2069]/g, "").replace(/[\u00a0\u202f]/g, " ");
function report(state: string, on: Versions = versions) {
  const { state: now } = compareRunsStates[state];
  if (now.status !== "ended" || now.end.end !== "complete") throw new Error(state);
  const all = trafficsOf(on);
  const traffic = all[0] as Traffic;
  return { traffic, made: reportOf(tableOf(now.end.pairs)!, now.end.use, traffic, all, namesIn(on)) };
}

describe("the comparison in words", () => {
  beforeAll(() => surfaceCatalogs(["compareRuns", "simulation", "compare"]));

  it("shows all that became of the requests, the lowest and the highest where the runs differ", () => {
    const { lines, lead, notes } = report("done").made;
    const line = (key: string) => lines.find((l) => l.key === key)!;
    expect(plain(line("requests-web").older)).toBe("1,054 to 1,069 answered (88% to 89%) and 131 to 146 failed");
    expect(plain(line("requests-web").newer)).toBe("1,200 answered (100%)");
    expect(plain(line("p50-web").older)).toBe("120 ms (requests: 1,200)");
    expect(plain(line("backlog").older)).toBe("310 at Paid orders");
    expect(line("component-invoices").older).toBe("—");
    expect(plain(lead)).toMatch(/^1,200 messages, up to 1 min.*played 4 times/);
    expect(notes.join()).toContain("a shorter time can also mean that more went wrong");
  });

  it("shows what was stopped or lost beside what was processed", () => {
    const { lines } = report("trouble").made;
    const newer = (key: string) => plain(lines.find((l) => l.key === key)!.newer);
    expect(newer("component-orders")).toBe("1,000 processed, 70 turned away, and 30 blocked");
    expect(newer("requests-web")).toBe(
      "999 to 1,089 answered (83% to 91%), 12 answered by a fallback, 0 to 90 failed, 59 lost, and 40 still waiting",
    );
  });

  it("puts use that isn't known in the notes, not in the table", () => {
    const { use, notes } = report("done").made;
    expect(use.map((l) => l.key)).toEqual(["use-azure.functions-requests"]);
    const said = notes.find((m) => m.startsWith("Monthly use"))!;
    expect(plain(said)).toContain("Service Bus Queue and Email sender");
  });

  it("says which simulations can't be played, on screen and copied", () => {
    const down = { atMs: 1, action: { do: "status" as const, node: "invoices", status: "down" as const } };
    const refused = { id: "r", title: "Invoices down", traffic: shopAfter.simulations![0].traffic, timeline: [down] };
    const on = { older: shopBefore, newer: { ...shopAfter, simulations: [refused] } };
    const { made, traffic } = report("done", on);
    const said = made.notes.find((m) => m.includes("Invoices down"))!;
    expect(plain(said)).toContain("isn't in both versions");
    expect(runsMarkdown(made, { older: "a", newer: "b" }, traffic)).toContain(literal(said));
  });

  it("copies the same as Markdown, with names taken literally", () => {
    const odd = "Pay | *now* <b>";
    const rename = (d: Versions["older"]) => ({
      ...d,
      nodes: d.nodes.map((n) => (n.id === "web" ? { ...n, label: odd } : n)),
    });
    const on = { older: rename(shopBefore), newer: rename(shopAfter) };
    const { made, traffic } = report("done", on);
    const text = plain(runsMarkdown(made, { older: "a_b", newer: "[new](x)" }, traffic));
    expect(text).not.toContain(odd);
    expect(text).not.toContain("[new](x)");
    const rows = text.split("\n").filter((l) => l.startsWith("|"));
    expect(rows).toHaveLength(4 + made.lines.length + made.use.length);
    for (const row of rows) expect(row.match(/(?<!\\)\|/g)).toHaveLength(4);
    expect(text).toContain("**Used in a month of this traffic**");
    for (const item of [...made.notes, ...made.about]) expect(text).toContain(plain(literal(item)).slice(0, 60));
  });
});
