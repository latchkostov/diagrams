import { beforeAll, describe, expect, it } from "vitest";
import { surfaceCatalogs } from "../../i18n/surfaces";
import { shopAfter, shopBefore } from "../../lab/compareFixture";
import { compareRunsStates } from "../../lab/compareRunsFixture";
import { judge } from "./judge";
import { trafficsOf, type Traffic, type Versions } from "./plan";
import { namesIn, reportOf, runsMarkdown } from "./words";

const versions: Versions = { older: shopBefore, newer: shopAfter };
const plain = (s: string) => s.replace(/[\u2066-\u2069]/g, "").replace(/[\u00a0\u202f]/g, " ");
function report(state: string, on: Versions = versions) {
  const { state: now, guessed = false } = compareRunsStates[state];
  if (now.status !== "ended" || now.end.end !== "complete") throw new Error(state);
  const traffic = trafficsOf(on)[0] as Traffic;
  return { traffic, made: reportOf(judge(now.end.pairs)!, now.end.use, traffic, namesIn(on), guessed) };
}

describe("the comparison in words", () => {
  beforeAll(() => surfaceCatalogs(["compareRuns", "simulation", "compare"]));

  it("shows both runs where they differ, with the share of all messages and the place of the backlog", () => {
    const lines = report("better").made.lines;
    const short = lines.find((l) => l.key === "short")!;
    expect(plain(short.older)).toBe("131 to 148 (11% to 12%)");
    expect(plain(short.newer)).toBe("0 (0%)");
    expect(short.verdict).toBe("Better");
    expect(plain(lines.find((l) => l.key === "backlog")!.older)).toBe("310 at Paid orders");
    expect(lines.find((l) => l.key === "deadLettered")!.verdict).toBeUndefined();
  });

  it("says why there's no verdict, and what wasn't compared", () => {
    const { lines, missing, remarks } = report("unclear").made;
    expect(lines.find((l) => l.key === "short")!.verdict).toBe("Couldn't tell");
    expect(lines.find((l) => l.key === "p50-web")!.note).toBe("No verdict");
    expect(remarks.join()).toContain("a call that fails at once");
    expect(missing.map(plain)).toContain("Response time at Shop website, 95% within: too few answers to tell.");
    expect(remarks.join()).toContain("matched by name");
  });

  it("puts use that can't be known on the list, not in the table", () => {
    const { use, missing } = report("better").made;
    expect(use.map((l) => l.key)).toEqual(["use-azure.functions-requests"]);
    expect(missing.some((m) => m.startsWith("Monthly use of") && m.includes("numbers wouldn't be right"))).toBe(true);
    expect(missing.some((m) => m.includes("doesn't count") && m.includes("Email sender"))).toBe(true);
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
    expect(rows).toHaveLength(2 + made.lines.length + made.use.length);
    for (const row of rows) expect(row.match(/(?<!\\)\|/g)).toHaveLength(5);
    expect(text).toContain("**Not compared**");
    expect(text).toContain("not of a real system");
  });
});
