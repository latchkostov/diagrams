import { renderToStaticMarkup } from "react-dom/server";
// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TroubleCallout } from "./TroubleCallout";
import { BottleneckCallout } from "./BottleneckCallout";
import type { CapacityView } from "./capacityModel";
import { readFileSync } from "node:fs";

it("keeps the freshness choice visible alongside Apply in compact mode", () => {
  const style = document.createElement("style");
  style.textContent = readFileSync("src/styles/capacity.css", "utf8");
  document.head.append(style);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() =>
      root.render(
        <TroubleCallout
          trouble={{
            key: "cache:hot",
            kind: "lag",
            node: "cache",
            headline: "Expiry waits",
            announce: "Expiry waits",
            detail: "Requests wait.",
            action: { kind: "cache", node: "cache", rule: "hot", step: "stale", cache: { rules: [] } },
          }}
          onAction={() => {}}
          onDismiss={() => {}}
        />,
      ),
    );
    host.querySelector('[data-testid="trouble-callout"]')!.classList.add("is-compact");
    const warning = host.querySelector<HTMLElement>('[data-testid="trouble-stale-tradeoff"]')!;
    expect(getComputedStyle(warning).clipPath).toBe("none");
    expect(getComputedStyle(warning).position).toBe("static");
    expect(host.querySelector('[data-testid="trouble-action"]')?.textContent).toContain("Serve stale while refreshing");
  } finally {
    flushSync(() => root.unmount());
    host.remove();
    style.remove();
  }
});

it("explains the freshness choice before a stale-serving action can be applied", () => {
  const html = renderToStaticMarkup(
    <TroubleCallout
      trouble={{
        key: "cache:hot",
        kind: "lag",
        node: "cache",
        headline: "Expiry waits",
        announce: "Expiry waits",
        detail: "Requests wait.",
        action: { kind: "cache", node: "cache", rule: "hot", step: "stale", cache: { rules: [] } },
      }}
      onAction={() => {}}
      onDismiss={() => {}}
    />,
  );
  expect(html).toContain("Readers may receive old data while it refreshes.");
  expect(html.indexOf('data-testid="trouble-stale-tradeoff"')).toBeLessThan(
    html.indexOf('data-testid="trouble-action"'),
  );
});

it("the consumer tutorial target stays inside the existing action button", () => {
  const html = renderToStaticMarkup(
    <TroubleCallout
      trouble={{
        key: "lag:orders",
        kind: "lag",
        node: "orders",
        headline: "Orders lag is rising",
        announce: "Orders lag is rising",
        detail: "Add another consumer to drain orders.",
        action: { kind: "add-consumer", node: "orders" },
      }}
      onAction={() => {}}
      onDismiss={() => {}}
    />,
  );
  expect(html).toMatch(
    /<button[^>]*data-testid="trouble-action"[^>]*data-action="add-consumer"[^>]*>.*<span data-testid="trouble-add-consumer">Add a consumer<\/span><\/button>/,
  );
  expect(html).toContain("Add a consumer");
});

it("clicking the consumer alias activates the existing action", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const action = vi.fn();
  try {
    flushSync(() =>
      root.render(
        <TroubleCallout
          trouble={{
            key: "lag:orders",
            kind: "lag",
            node: "orders",
            headline: "Orders lag is rising",
            announce: "Orders lag is rising",
            detail: "Messages wait for a reader.",
            action: { kind: "add-consumer", node: "orders" },
          }}
          onAction={action}
          onDismiss={() => {}}
        />,
      ),
    );
    const target = host.querySelector<HTMLElement>('[data-testid="trouble-add-consumer"]');
    expect(target).not.toBeNull();
    target!.click();
    expect(action).toHaveBeenCalledWith(
      { kind: "add-consumer", node: "orders" },
      "Add a consumer",
      expect.any(Function),
    );
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
});

it("the consumer tutorial action works when capacity replaces the Trouble callout", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const addConsumer = vi.fn();
  try {
    flushSync(() =>
      root.render(
        <BottleneckCallout
          view={{
            nodes: {},
            tone: "warn",
            headline: "Nobody reads Orders",
            detail: "Messages wait for a reader.",
            fix: null,
            addConsumer: "orders",
            converged: true,
          }}
          onAddConsumer={addConsumer}
        />,
      ),
    );
    const target = host.querySelector<HTMLElement>('[data-testid="trouble-add-consumer"]');
    expect(target).not.toBeNull();
    target!.click();
    expect(addConsumer).toHaveBeenCalledExactlyOnceWith("orders");
  } finally {
    flushSync(() => root.unmount());
    host.remove();
  }
});

// The edit's code may be here (the view changes at once) or still download (it changes later). With `onOpenPanel` the
// action's button becomes "Inputs"; without it, the button goes.
describe.each([
  ["a fix", { fix: { label: "3 replicas", changes: [] } }],
  ["a reader", { fix: null, addConsumer: "orders" }],
])("the focus once %s is made", (_, offer) => {
  const plain = { nodes: {}, tone: "ok", headline: "Healthy", detail: "", converged: true, fix: null };
  it.each([
    { button: "becomes Inputs", left: undefined },
    { button: "goes", left: undefined },
    { button: "becomes Inputs", left: "another control" },
    { button: "goes", left: "another control" },
    { button: "becomes Inputs", left: "the page" },
    { button: "goes", left: "the page" },
    { button: "goes", left: "a toast, and back" },
    { button: "becomes Inputs", left: undefined, safari: true },
    { button: "goes", left: undefined, safari: true },
  ])("the button $button, the person left for: $left, Safari: $safari", ({ button, left, safari }) => {
    const host = document.createElement("div");
    const other = document.createElement("button");
    document.body.append(host, other);
    const root = createRoot(host);
    const render = (view: object) =>
      flushSync(() =>
        root.render(
          <BottleneckCallout
            view={view as CapacityView}
            onApply={() => {}}
            onAddConsumer={() => {}}
            onOpenPanel={button === "goes" ? undefined : () => {}}
          />,
        ),
      );
    try {
      render({ ...plain, ...offer });
      const action = host.querySelector("button")!;
      if (!safari) action.focus(); // Safari doesn't focus a button that is clicked.
      action.click();
      if (left === "the page") action.blur();
      else if (left) other.focus();
      if (left === "a toast, and back") action.focus();
      render(plain);
      const stays = !left || left === "a toast, and back";
      const callout = host.querySelector('[data-testid="bottleneck-callout"]');
      expect(document.activeElement).toBe(stays ? callout : left === "the page" ? document.body : other);
    } finally {
      flushSync(() => root.unmount());
      host.remove();
      other.remove();
    }
  });
});

afterEach(() => window.history.replaceState(null, "", "/"));
it.each([
  [
    "resizing",
    { fix: { label: "3 replicas of Packers", changes: [{ nodeId: "packers", key: "replicas", from: 2, to: 3 }] } },
  ],
  ["a reader", { fix: null, addConsumer: "orders" }],
])("a challenge hears what's wrong, without the button or the words for %s", (_, more) => {
  const html = () =>
    renderToStaticMarkup(
      <BottleneckCallout
        view={
          {
            nodes: {},
            tone: "warn",
            headline: "Orders pile up",
            detail: "Messages wait.",
            converged: true,
            ...more,
          } as CapacityView
        }
        onApply={() => {}}
        onAddConsumer={() => {}}
      />,
    );
  const offers = /bottleneck-(?:fix|apply|add-consumer)/;
  expect(html()).toMatch(offers);
  window.history.replaceState(null, "", "/?tutorial=challenge-after-the-sale");
  expect(html()).not.toMatch(offers);
  expect(html()).toContain("Orders pile up");
});

it("a floating status strip uses no obstacle placement or inline translation", () => {
  const html = renderToStaticMarkup(
    <TroubleCallout
      floating
      onDismiss={() => {}}
      trouble={{
        key: "lag:orders",
        kind: "lag",
        node: "orders",
        headline: "Orders lag is rising",
        announce: "Orders lag is rising",
        detail: "Messages wait for a reader.",
        action: { kind: "events", node: "orders" },
      }}
    />,
  );
  expect(html).toContain("is-status-strip");
  expect(html).not.toContain("style=");
});
