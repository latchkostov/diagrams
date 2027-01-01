// @vitest-environment happy-dom
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { tryTrafficNames, tryTrafficQueues, tryTrafficStates } from "../../lab/tryTrafficFixture";
import { TryResult } from "./TryResult";

function show(state: string, over: Partial<Parameters<typeof TryResult>[0]> = {}) {
  const { view, stale = false, refused, calculated, simulation = null } = tryTrafficStates[state];
  const host = document.createElement("div");
  flushSync(() =>
    createRoot(host).render(
      <TryResult
        view={view}
        stale={stale}
        title={simulation}
        name={(id) => tryTrafficNames[id]}
        isQueue={(id) => tryTrafficQueues.includes(id)}
        calculated={calculated}
        refused={refused}
        {...over}
      />,
    ),
  );
  const part = (id: string) => host.querySelector<HTMLElement>(`[data-testid="try-traffic-${id}"]`);
  // Without the marks that keep a name in its own direction.
  const text = (id: string) => part(id)?.textContent?.replace(/[\u2068\u2069]/g, "") ?? "";
  return { host, part, text };
}

it("names only settings that were played, what gave way first and how that was seen", () => {
  const { text } = show("answer");
  expect(text("result")).toBe(
    "Measured: holds at 3×, not at 4×" +
      "First to give way: Orders, 16.5 s into the run." +
      "What waited there kept growing, to 1,240 by the time the traffic ended. Not keeping up: Order worker.",
  );
  expect(text("notes")).toContain("Nothing between 3× and 4× was played.");
  expect(text("notes")).toContain("Each run lasted 60 s; something that piles up slowly can need longer.");
  expect(text("notes")).toContain("The calculation puts the first overload at 2.5×");
  expect(text("levels")).toBe("1×: held2×: held3×: held twice4×: didn't hold, twice");
});

it("compares with the calculation only when the two differ", () => {
  expect(show("answer", { calculated: 4 }).text("notes")).not.toContain("calculation");
  expect(show("answer", { calculated: undefined }).text("notes")).not.toContain("calculation");
  expect(show("answer", { calculated: null }).text("notes")).toContain("The calculation finds no overload");
  expect(show("top").text("notes")).not.toContain("calculation");
  expect(show("top", { calculated: 8 }).text("notes")).toContain("first overload at 8×");
});

it("gives the range when two runs disagree, and takes numbers from the finer one", () => {
  const { text } = show("range");
  expect(text("result")).toContain("holds at 1.5×, not at 2.5×");
  expect(text("result")).toContain("First to give way: Checkout");
  expect(text("result")).toContain("It gave up on 5% of its work, because answers came too late.");
  expect(text("result")).toContain("It mostly waited for Payments.");
  expect(text("result")).toContain("In the other run it was Payments first.");
  expect(text("notes")).toContain("At 2×, one run held and one didn't.");
});

it("names the expectation that wasn't met, what gave way although all were met, and what was left out", () => {
  const { host, text } = show("expectations");
  expect(text("result")).toContain("holds at 2×");
  expect(text("result")).toContain("At 2× the expectations are met, but Payments gave way all the same.");
  expect(host.textContent).toContain("Exactly 300 orders arrive");
});

it("says where a missed expectation is measured when nothing else shows what gave way", () => {
  expect(show("quiet").text("result")).toBe(
    "Measured: holds at 1×, not at 1.25×" +
      "Expectation not met: Checkout p95 stays under 300 ms" +
      "That's measured at Checkout. No component stood out as the first to give way.",
  );
});

it("claims only what was played when nothing held, all did, or it isn't finished", () => {
  expect(show("never").text("result")).toContain("Measured: doesn't hold at any traffic played, from 0.1× to 1×");
  expect(show("more").text("result")).toContain("doesn't hold at any traffic played, from 0.1× to 10×");
  expect(show("more").text("result")).toContain("Expectation not met: At least 9,000 orders arrive");
  expect(show("top").text("result")).toBe("Measured: holds at all traffic played, up to 10×");
  const { text } = show("stopped");
  expect(text("result")).toContain("So far: held at 2×, not at 4×");
  expect(text("notes")).toContain("You stopped it before this was certain.");
  expect(text("notes")).toContain("Not every setting here was checked with a second run.");
  expect(text("levels")).toBe("1×: held2×: held4×: didn't hold");
  expect(show("time").text("result")).toBe("So far: held at 1×");
  expect(show("answer").host.textContent).toContain(
    "Traffic between these settings, or beyond them, can do differently",
  );
});

it("says why it can't tell, where that is the answer and where it lies between", () => {
  expect(show("tooBig").text("result")).toBe(
    "Measured: holds at 3×. Above that isn't certain.4× is too big to play here.",
  );
  expect(show("scaling").text("result")).toContain("a longer run might hold");
  expect(show("outage").text("result")).toMatch(/^Couldn't tell.*This simulation takes something down or changes it/);
  expect(show("outage").text("result")).toContain(
    "Something did go wrong in what was played:First to give way: Payments",
  );
  expect(show("lost").text("result")).toContain("Payments lost 2 of 5 messages: too few to tell");
  expect(show("anyway").text("result")).toContain(
    "Payments lost 14 of 1,200 messages. Some are lost even when they're sent one at a time",
  );
  expect(show("fallback").text("result")).toContain("Checkout answered some requests with a fallback");
  expect(show("few").text("result")).toBe(
    "Measured: holds at 0.25×. Above that isn't certain." +
      "At 0.3×, too few messages from Checkout were played to be sure." +
      "Something did go wrong in what was played:" +
      "First to give way: Payments, 8 s into the run.It turned away 12% of what reached it.",
  );
});

it("names both when two gave way at the same moment", () => {
  expect(show("together").text("result")).toBe(
    "Measured: holds at 1×, not at 1.25×" +
      "First to give way, at the same moment: Orders and Payments, 16.5 s into the run." +
      "Orders: What waited there kept growing, to 1,240 by the time the traffic ended. Not keeping up: Order worker." +
      "Payments: It turned away 12% of what reached it.",
  );
});

it("says how long the runs really lasted, and only that what was played twice was", () => {
  const { host, text } = show("rising");
  expect(text("result")).toContain("work had begun to pile up, but not enough to be sure");
  expect(text("notes")).toContain("The runs lasted from 41.2 to 48 s");
  expect(host.textContent).toContain("Each setting that the answer rests on was played again with other luck.");
  expect(show("more").host.textContent).toContain("other luck");
  expect(show("outage").host.textContent).not.toContain("other luck");
});

it("doesn't claim the lower settings when only more traffic held", () => {
  expect(show("above").text("result")).toBe("Measured: holds at 10×");
  expect(show("above").text("notes")).toContain("At some lower settings it didn't hold, or that couldn't be told");
});

it("says so instead of offering a run that Live would refuse", () => {
  const { part, text } = show("refused", { onPlay: () => {} });
  expect(part("play")).toBeNull();
  expect(text("refused")).toContain("it's more traffic than one file may have");
});

it("plays the setting that didn't hold, and says why when it can't", () => {
  const onPlay = vi.fn();
  const now = show("answer", { onPlay });
  expect(now.text("play")).toBe("Play 4×");
  now.part("play")!.click();
  expect(onPlay).toHaveBeenCalledTimes(1);

  const old = show("stale", { onPlay });
  expect(old.text("result")).toContain("This result is from before your last change.");
  old.part("play")!.click();
  const following = show("answer", { onPlay, disabledHint: "Someone else drives" });
  expect(following.part("play")!.title).toBe("Someone else drives");
  following.part("play")!.click();
  expect(onPlay).toHaveBeenCalledTimes(1);
  // Where nothing unsaved can be played there's no button at all.
  expect(show("answer").part("play")).toBeNull();
});

it("reads out the start and the answer, not every step", () => {
  const { part, text } = show("running");
  expect(part("result")!.getAttribute("role")).toBe("status");
  expect(text("result")).toBe("Playing rising traffic…");
  expect(text("now")).toBe("Now at 4× again, with other luck.");
  expect(part("result")!.contains(part("now"))).toBe(false);
});
