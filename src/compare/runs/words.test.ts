import { beforeAll, describe, expect, it } from "vitest";
import { surfaceCatalogs } from "../../i18n/surfaces";
import { shopAfter, shopBefore } from "../../lab/compareFixture";
import { compareRunsStates, played } from "../../lab/compareRunsFixture";
import { literal } from "../exportText";
import { judge } from "./judge";
import { trafficsOf, type Traffic, type Versions } from "./plan";
import { namesIn, reportOf, runsMarkdown } from "./words";

const versions: Versions = { older: shopBefore, newer: shopAfter };
const plain = (s: string) => s.replace(/[\u2066-\u2069]/g, "").replace(/[\u00a0\u202f]/g, " ");
function report(state: string, on: Versions = versions) {
  const { state: now, guessed = false } = compareRunsStates[state];
  if (now.status !== "ended" || now.end.end !== "complete") throw new Error(state);
  const all = trafficsOf(on);
  const traffic = all[0] as Traffic;
  return { traffic, made: reportOf(judge(now.end.pairs)!, now.end.use, traffic, all, namesIn(on), guessed) };
}

describe("the comparison in words", () => {
  beforeAll(() => surfaceCatalogs(["compareRuns", "simulation", "compare"]));

  it("shows both runs where they differ, with the share of all requests and the place of the backlog", () => {
    const { lines, lead } = report("better").made;
    const line = (key: string) => lines.find((l) => l.key === key)!;
    expect(plain(line("requests-web").older)).toBe("1,052 to 1,069 (88% to 89%) and 131 to 148 failed");
    expect(plain(line("requests-web").newer)).toBe("1,200 (100%)");
    expect(line("requests-web").verdict).toBe("Better");
    expect(plain(line("backlog").older)).toBe("310 at Paid orders");
    expect(line("backlog").verdict).toBeUndefined();
    expect(line("work-email").verdict).toBeUndefined();
    expect(plain(lead)).toMatch(/^1,200 messages, up to 1 min/);
  });

  it("says for how long Free play sent messages when that is shorter than usual", () => {
    const all = trafficsOf(versions);
    const pair = { older: played({ sendingMs: 33_000 }), newer: played({ sendingMs: 33_000 }) };
    const made = reportOf(judge([pair])!, undefined, all[0] as Traffic, all, namesIn(versions), false);
    expect(plain(made.lead)).toContain("sent within 33 sec");
  });

  it("says why there's no verdict, and what wasn't compared", () => {
    const { lines, missing, remarks } = report("unclear").made;
    const requests = lines.find((l) => l.key === "requests-web")!;
    expect(requests.verdict).toBe("Couldn't tell");
    expect(plain(requests.newer)).toContain("12 of them by a fallback, 0 to 90 failed, and 40 still waiting");
    expect(lines.find((l) => l.key === "p50-web")!.note).toBe("No verdict");
    expect(remarks.join()).toContain("a call that fails at once");
    expect(missing.map(plain)).toContain("There were too few answers to tell all response times at Shop website.");
    expect(remarks.join()).toContain("matched by name");
  });

  it("puts use that can't be known on the list, not in the table", () => {
    const { use, missing } = report("better").made;
    expect(use.map((l) => l.key)).toEqual(["use-azure.functions-requests"]);
    expect(missing.some((m) => m.startsWith("Monthly use of") && m.includes("can't be told"))).toBe(true);
    expect(missing.some((m) => m.includes("doesn't count") && m.includes("Email sender"))).toBe(true);
  });

  it("says which simulations can't be played, on screen and copied", () => {
    const down = { atMs: 1, action: { do: "status" as const, node: "invoices", status: "down" as const } };
    const refused = { id: "r", title: "Invoices down", traffic: shopAfter.simulations![0].traffic, timeline: [down] };
    const on = { older: shopBefore, newer: { ...shopAfter, simulations: [refused] } };
    const { made, traffic } = report("better", on);
    const said = made.missing.find((m) => m.includes("Invoices down"))!;
    expect(plain(said)).toContain("only in the newer version");
    expect(runsMarkdown(made, { older: "a", newer: "b" }, traffic)).toContain(literal(said));
  });

  it("copies the same as Markdown, with names taken literally", () => {
    const odd = "Pay | *now* <b>";
    const rename = (d: Versions["older"]) => ({
      ...d,
      nodes: d.nodes.map((n) => (n.id === "web" ? { ...n, label: odd } : n)),
    });
    const on = { older: rename(shopBefore), newer: rename(shopAfter) };
    const { made, traffic } = report("better", on);
    const text = plain(runsMarkdown(made, { older: "a_b", newer: "[new](x)" }, traffic));
    expect(text).not.toContain(odd);
    expect(text).not.toContain("[new](x)");
    const rows = text.split("\n").filter((l) => l.startsWith("|"));
    expect(rows).toHaveLength(4 + made.lines.length + made.use.length);
    for (const row of rows) expect(row.match(/(?<!\\)\|/g)).toHaveLength(5);
    expect(text).toContain("**Not compared**");
    expect(text).toContain("**Used in a month of this traffic**");
    for (const item of [...made.remarks, ...made.missing, ...made.about])
      expect(text).toContain(plain(literal(item)).slice(0, 60));
  });
});
