import { describe, expect, it } from "vitest";
import { prng } from "../lab/generators";
import { LIMITS, olderHalf, plan, WORK, type Candidate, type Limits, type VersionRow } from "./plan";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const START = Date.UTC(2026, 0, 5, 9);

/** The versions there would be after these offers, with a clock of its own. */
function history(limits: Limits = LIMITS) {
  let rows: VersionRow[] = [];
  let id = 0;
  return {
    get rows() {
      return rows;
    },
    of: (slug: string) => rows.filter((r) => r.slug === slug).reverse(),
    offer(offer: Partial<Candidate> & { at: number; soon?: boolean }, now = offer.at) {
      const { soon, ...given } = offer;
      const row = { slug: "my-shop", cause: "work" as const, bytes: 1000, hash: `h${id + 1}`, v: 1, ...given };
      const decided = plan(rows, { ...row, soon }, now, limits);
      if (!decided.keep) return decided.why;
      rows = rows.filter((r) => !decided.remove.includes(r.id));
      rows.push({ ...row, id: ++id });
      return "kept";
    },
  };
}

describe("which versions are kept", () => {
  it("keeps a state once, and one that only time brings not too soon after the last", () => {
    const h = history();
    expect(h.offer({ at: START, hash: "a" })).toBe("kept");
    expect(h.offer({ at: START + DAY, hash: "a" })).toBe("same");
    expect(h.offer({ at: START + 5 * MINUTE, soon: true })).toBe("soon");
    expect(h.offer({ at: START + 5 * MINUTE, cause: "ai" })).toBe("kept");
    expect(h.offer({ at: START + 5 * MINUTE + WORK, soon: true })).toBe("kept");
    // The person asks for it: also when nothing has changed.
    expect(h.offer({ at: START + 30 * MINUTE, hash: "h3", named: true })).toBe("kept");
  });

  it("goes on when the clock was ahead and has been set right", () => {
    const h = history();
    h.offer({ at: START + 400 * DAY });
    expect(h.offer({ at: START, soon: true })).toBe("kept");
    // A date still to come counts as today's: it isn't thinned out before its time.
    expect(h.rows).toHaveLength(2);
  });

  it("thins a year of daily work to one a day, then one a week, and keeps every named version", () => {
    const h = history();
    // Eight versions a day, a named one on the first of every fourth week.
    for (let day = 0; day < 365; day++)
      for (let n = 0; n < 8; n++) {
        const named = day % 28 === 0 && n === 3;
        h.offer({ at: START + day * DAY + n * 45 * MINUTE, ...(named ? { named, name: `Week ${day / 7}` } : {}) });
      }
    const now = START + 364 * DAY + 6 * 60 * MINUTE;
    const auto = h.rows.filter((r) => !r.named);
    const age = (r: VersionRow) => (now - r.at) / DAY;
    expect(h.rows.filter((r) => r.named)).toHaveLength(14);
    expect(auto.filter((r) => age(r) < 1.9).length).toBeGreaterThanOrEqual(15);
    const days = auto.filter((r) => age(r) > 3 && age(r) < 59);
    expect(days.length).toBeGreaterThan(50);
    expect(new Set(days.map((r) => Math.floor((r.at - START) / DAY))).size).toBe(days.length);
    // What's left of a day is how it ended.
    expect(days.every((r) => (r.at - START) % DAY === 7 * 45 * MINUTE)).toBe(true);
    const weeks = auto.filter((r) => age(r) > 62);
    expect(weeks.length).toBeGreaterThan(40);
    expect(weeks.length).toBeLessThan(47);
    expect(h.rows.length).toBeLessThan(200);
  });

  it("refuses another named version when those take all they may, and never drops one for it", () => {
    const h = history({ ...LIMITS, bytes: 5000, namedBytes: 3000 });
    for (let n = 0; n < 3; n++) expect(h.offer({ at: START + n, named: true })).toBe("kept");
    expect(h.offer({ at: START + 3, named: true })).toBe("full");
    expect(h.offer({ at: START + 4 })).toBe("kept");
    expect(h.offer({ at: START + 5 })).toBe("kept");
    expect(h.offer({ at: START + 6 })).toBe("kept");
    expect(h.rows.map((r) => r.id)).toEqual([1, 2, 3, 5, 6]);
  });

  it("takes from the oldest of all diagrams when the browser is full, never a named one", () => {
    const h = history();
    h.offer({ at: START, slug: "my-a", named: true });
    for (let n = 1; n < 5; n++) h.offer({ at: START + n, slug: n % 2 ? "my-a" : "my-b" });
    expect(olderHalf(h.rows)).toEqual([3, 2]);
  });
});

describe("whatever is offered", () => {
  it.each(Array.from({ length: 60 }, (_, i) => i))("holds the limits (seed %i)", (seed) => {
    const random = prng(seed);
    const limits: Limits = {
      bytes: 20_000 + random() * 60_000,
      namedBytes: 10_000 + random() * 5_000,
      rows: 20 + Math.floor(random() * 60),
      perDiagram: 5 + Math.floor(random() * 30),
    };
    const h = history(limits);
    const slugs = Array.from({ length: 1 + Math.floor(random() * 6) }, (_, i) => `my-${i}`);
    const named: number[] = [];
    let now = START;
    for (let n = 0; n < 400; n++) {
      // Mostly forward; now and then the clock is set back.
      now += random() < 0.03 ? -random() * 90 * DAY : random() ** 6 * 40 * DAY;
      const slug = slugs[Math.floor(random() * slugs.length)];
      const want = random() < 0.06;
      const before = h.rows.length;
      const kept = h.offer(
        { at: now - random() * MINUTE, slug, bytes: 100 + random() * 3000, ...(want ? { named: true } : {}) },
        now,
      );
      if (kept === "kept") {
        // What was just offered is the newest one, whatever had to go for it.
        const [newest] = h.of(slug);
        expect(newest.hash).toBe(`h${newest.id}`);
        expect(newest.at).toBeLessThanOrEqual(now);
        if (want) named.push(newest.id);
      } else expect(h.rows).toHaveLength(before);
      const ids = new Set(h.rows.map((r) => r.id));
      expect(named.every((id) => ids.has(id))).toBe(true);
      expect(h.rows.reduce((sum, r) => sum + r.bytes, 0)).toBeLessThanOrEqual(limits.bytes);
      expect(h.rows.length).toBeLessThanOrEqual(limits.rows);
      for (const s of slugs) expect(h.of(s).filter((r) => !r.named).length).toBeLessThanOrEqual(limits.perDiagram);
    }
    expect(named.length).toBeGreaterThan(0);
  });

  it("keeps every diagram's newest while others have older ones to give", () => {
    const h = history({ bytes: 20_000, namedBytes: 5000, rows: 5000, perDiagram: 200 });
    for (let n = 0; n < 10; n++) h.offer({ at: START + n * MINUTE, slug: `my-${n}` });
    for (let n = 0; n < 200; n++) h.offer({ at: START + DAY + n * WORK, slug: "my-0" });
    for (let n = 1; n < 10; n++) expect(h.of(`my-${n}`)).toHaveLength(1);
    expect(h.rows).toHaveLength(20);
  });
});
