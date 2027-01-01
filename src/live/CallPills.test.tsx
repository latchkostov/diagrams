// @vitest-environment happy-dom
import { renderToStaticMarkup } from "react-dom/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { intersects } from "../canvas/geometry/rect";
import { CallPills } from "./CallPills";
import { ThreadCeiling } from "./ThreadCeiling";

vi.mock("@xyflow/react", () => ({
  useStore: (select: (s: object) => unknown) =>
    select({ nodeLookup: new Map(), transform: [0, 0, 1], width: 1000, height: 800 }),
}));
vi.mock("../canvas/edges/useEdgeRoute", () => ({
  useRoutingOptions: () => ({}),
  useAllRoutes: () =>
    new Map([
      [
        "call",
        {
          points: [
            { x: 440, y: 72 },
            { x: 440, y: 300 },
          ],
        },
      ],
    ]),
  routeInputFromStore: () => ({ nodes: [{ rect: { x: 330, y: 0, width: 220, height: 72 } }] }),
}));

it("reuses the placed origin pill for herds and held waiters", () => {
  for (const [fetches, waiting, expected] of [
    [60, 0, "60 fetches for one item"],
    [1, 59, "1 fetch · 59 waiting"],
  ] as const) {
    const markup = renderToStaticMarkup(
      <CallPills
        calls={[{ id: "call", held: 0, inFlight: fetches, herd: { item: 1, fetches, waiting, seconds: 0.2 } }]}
      />,
    );
    expect(markup).toContain(expected);
    expect(markup.includes("is-herd")).toBe(fetches > 1);
    expect(markup).not.toContain("is-timeout");
  }
});

it("updates waiter counts and herd visibility while the single call's other metrics stay unchanged", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  const render = (waiting?: number) =>
    act(() =>
      root.render(
        <CallPills
          calls={[
            {
              id: "call",
              held: 0,
              inFlight: 1,
              ...(waiting === undefined ? {} : { herd: { item: 1, fetches: 1, waiting, seconds: 0.2 } }),
            },
          ]}
        />,
      ),
    );
  try {
    await render(20);
    expect(host.textContent).toContain("20 waiting");
    await render(80);
    expect(host.textContent).toContain("80 waiting");
    await render();
    expect(host.textContent).not.toContain("waiting");
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each([1, 1.6])("reserves live node readouts at counter-scale %s", (readoutScale) => {
  const markup = renderToStaticMarkup(
    <CallPills calls={[{ id: "call", held: 4, inFlight: 4 }]} readoutScale={readoutScale} />,
  );
  const position = /left:([\d.-]+)px;top:([\d.-]+)px/.exec(markup);
  expect(position).not.toBeNull();
  const box = { x: Number(position![1]), y: Number(position![2]), width: 100, height: 20 };
  expect(intersects(box, { x: 330, y: 79, width: 320 * readoutScale, height: 21 * readoutScale })).toBe(false);
});

it.each([true, false])("shows the pool and its queue in the existing pill (held: %s)", (held) => {
  const markup = renderToStaticMarkup(
    <CallPills
      calls={[
        {
          id: "call",
          held: held ? 100 : 0,
          inFlight: 40,
          queued: held ? 60 : 312,
          pool: 40,
          from: "Checkout",
          to: "Payment provider",
        },
      ]}
      readoutScale={1.8}
      presenting
    />,
  );
  expect(markup).toContain(held ? "40 calls · 60 waiting for a connection" : "40 of 40 connections · 312 queued");
  expect(markup).toContain(held ? "100 Checkout threads held" : "no thread held");
  expect(markup).toContain("transform:scale(1.8)");
  expect(markup).toContain('aria-label="');
  expect(markup).toContain('data-call-edge="call"');
  expect(markup).not.toContain('title="');
});

it("explains the pool ceiling instead of claiming all free threads can send calls", () => {
  const html = renderToStaticMarkup(
    <ThreadCeiling
      noun="threads"
      wait={{
        workMs: 10,
        callMs: 15,
        threadHoldMs: 25,
        memoryResidenceMs: 200,
        replyMs: 15,
        poolCeiling: 200,
        slots: 100,
        ceiling: 4000,
      }}
    />,
  );
  expect(html).toContain("Connection pool limits calls to 200 req/s");
  expect(html).not.toContain("4,000 req/s");
});

it("call annotations keep a pale pill and a separate loss glyph", () => {
  const lost = renderToStaticMarkup(
    <CallPills calls={[{ id: "call", held: 0, inFlight: 1, timedOut: 5 }]} readoutScale={1} />,
  );
  expect(lost).toContain('class="lv-pill-glyph is-loss"');
  expect(lost).toContain(">✕</span>");
  expect(lost).not.toContain("<bdi>✕");
  const flight = renderToStaticMarkup(<CallPills calls={[{ id: "call", held: 0, inFlight: 1 }]} readoutScale={1} />);
  expect(flight).toContain(">↗</span>");
  expect(flight).not.toContain("<bdi>↗");
  expect(flight).not.toContain("is-loss");
});

it("colours the retry glyph independently from the pale annotation words", () => {
  const html = renderToStaticMarkup(
    <CallPills
      calls={[{ id: "call", held: 0, inFlight: 1, windowRequests: 10, windowAttempts: 23, windowRetried: 10 }]}
    />,
  );
  expect(html).toContain('class="lv-pill-glyph is-retry"');
  expect(html).toContain(">↻</span>");
});

it("the pill says how much the fallback answers, while calls fail and while the breaker is open", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  const plain = () => host.textContent?.replace(/[\u2066-\u2069]/g, "");
  const render = (call: object) =>
    act(() =>
      root.render(
        <CallPills
          calls={[{ id: "call", from: "Page", to: "Reviews", held: 2, inFlight: 2, windowSucceeded: 62, ...call }]}
        />,
      ),
    );
  try {
    await render({});
    expect(plain()).not.toContain("fallback");
    // Only the fallback's count changes: the memoized pill must still notice.
    await render({ windowFallback: 38 });
    expect(plain()).toContain("· fallback 38%");
    // Rounding never hides a few answers, or claims every call was answered while one succeeded.
    await render({ windowFallback: 0.1 });
    expect(plain()).toContain("fallback 1%");
    await render({ windowFallback: 1000, windowSucceeded: 1 });
    expect(plain()).toContain("fallback 99%");
    const breaker = { state: "open", remainingMs: 2400, probes: 3, probesSettled: 0 };
    await render({ windowFallback: 5, windowSucceeded: 0, breaker });
    expect(plain()).toContain("● Open · fallback 100% · 3 s");
    const alarm = () => host.querySelector(".lv-pill-glyph.is-loss") !== null;
    expect(alarm()).toBe(true);
    // Nothing is left unanswered, so an open breaker is no alarm.
    await render({ windowFallback: 5, windowSucceeded: 0, breaker, unanswered: 0 });
    expect(plain()).toContain("● Open · fallback 100% · 3 s");
    expect(alarm()).toBe(false);
    // After the outage only the share is left to say.
    await render({ windowFallback: 5, windowSucceeded: 0, held: 0, inFlight: 0, unanswered: 0 });
    expect(plain()).toBe("↗ Fallback 100%");
    await render({ windowFallback: 5, windowSucceeded: 0, breaker });
    expect(host.querySelector('[data-testid="call-pill-call"]')?.getAttribute("aria-label")).toMatch(
      /answered 5 calls from a fallback lately\./,
    );
  } finally {
    await act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("calls that fail without timing out look failed, and say so", () => {
  const markup = renderToStaticMarkup(
    <CallPills calls={[{ id: "call", held: 0, inFlight: 2, timedOut: 0, unanswered: 12 }]} />,
  );
  expect(markup).toContain("is-timeout");
  expect(markup).toContain("12 processing attempts failed");
});

it("calls that failed say so, not that none are in flight", () => {
  const text = (call: object) => {
    const markup = renderToStaticMarkup(
      <CallPills calls={[{ id: "call", held: 0, inFlight: 0, timedOut: 0, unanswered: 4, ...call }]} />,
    );
    return new DOMParser()
      .parseFromString(markup, "text/html")
      .querySelector("bdi")!
      .textContent.replace(/[\u2066-\u2069]/g, "");
  };
  expect(text({})).toBe("4 failed");
  expect(text({ windowFallback: 1, windowSucceeded: 1 })).toBe("4 failed · fallback 50%");
  expect(text({ inFlight: 2 })).toBe("2 in flight");
});
