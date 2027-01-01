// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { expect, it, vi } from "vitest";
import { PaletteDialog } from "./PaletteDialog";
import { paletteHost, publish } from "./host";
import type { Command } from "./rank";
import { captureModalTypeAhead, typeAheadActive } from "../canvas/typeAhead";

const source = vi.hoisted(() => ({ commands: [] as Command[] }));

vi.mock("./sources", () => ({
  collectCommands: () => source.commands,
}));

it("keeps the typed prefix until the search actually takes focus and runs the whole query", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const run = vi.fn();
  const close = vi.fn();
  source.commands = [{ id: "action:properties", label: "Diagram properties", group: "actions", idle: true, run }];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const capture = captureModalTypeAhead(close);
  const focus = HTMLInputElement.prototype.focus;
  const delayedFocus = vi.spyOn(HTMLInputElement.prototype, "focus").mockImplementation(function (
    this: HTMLInputElement,
  ) {
    if (this.getAttribute("data-testid") === "command-input")
      for (const key of "diagra")
        window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    focus.call(this);
  });
  try {
    await act(() =>
      root.render(
        <PaletteDialog view="canvas" diagrams={[]} onOpenDiagram={() => {}} onClose={close} typeAhead={capture.stop} />,
      ),
    );
    const input = document.querySelector<HTMLInputElement>('[data-testid="command-input"]');
    if (!input) throw new Error("Missing palette search");
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("diagra");
    await act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (!setValue) throw new Error("Missing native text setter");
      setValue.call(input, input.value + "m properties");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("diagram properties");
    await act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    await act(() => vi.runAllTimers());
    expect(close).toHaveBeenCalledOnce();
    expect(run).toHaveBeenCalledOnce();
  } finally {
    capture.stop();
    delayedFocus.mockRestore();
    await act(() => root.unmount());
    host.remove();
    paletteHost.reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it.each([false, true])("keeps pending typing through blocked focus (Enter held: %s)", async (enterHeld) => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const wrong = vi.fn();
  const properties = vi.fn();
  source.commands = [
    { id: "live", label: "Go live", group: "actions", idle: true, run: wrong },
    { id: "properties", label: "Diagram properties", group: "actions", idle: true, run: properties },
  ];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const capture = captureModalTypeAhead(() => {});
  const blockedFocus = vi.spyOn(HTMLInputElement.prototype, "focus").mockImplementation(() => {});
  try {
    await act(() =>
      root.render(
        <PaletteDialog
          view="canvas"
          diagrams={[]}
          onOpenDiagram={() => {}}
          onClose={() => flushSync(() => root.render(null))}
          typeAhead={capture.stop}
        />,
      ),
    );
    const input = document.querySelector<HTMLInputElement>('[data-testid="command-input"]')!;
    expect(typeAheadActive()).toBe(true);
    await act(() => {
      for (const key of "diagram properties")
        window.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      if (enterHeld)
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    blockedFocus.mockRestore();
    await act(() => vi.advanceTimersToNextFrame());
    expect(typeAheadActive()).toBe(false);
    if (!enterHeld) {
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe("diagram properties");
      await act(() => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });
    }
    await act(() => vi.runAllTimers());
    expect(properties).toHaveBeenCalledOnce();
    expect(wrong).not.toHaveBeenCalled();
  } finally {
    capture.stop();
    blockedFocus.mockRestore();
    await act(() => root.unmount());
    host.remove();
    paletteHost.reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("completes Go to node before the next key can act on the restored node", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const host = document.createElement("div");
  const node = document.createElement("button");
  document.body.append(host, node);
  node.focus();
  const root = createRoot(host);
  const events: string[] = [];
  source.commands = [
    {
      id: "node:a",
      label: "A",
      group: "nodes",
      idle: true,
      run: () => events.push(document.activeElement === node && !node.inert ? "go to A" : "before focus returned"),
    },
  ];
  try {
    await act(() =>
      root.render(
        <PaletteDialog view="canvas" diagrams={[]} onOpenDiagram={() => {}} onClose={() => root.render(null)} />,
      ),
    );
    const input = document.querySelector<HTMLInputElement>('[data-testid="command-input"]')!;
    expect(document.activeElement).toBe(input);
    await act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(document.activeElement).toBe(node);
    node.addEventListener("keydown", () => events.push("next edge"));
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "]", ctrlKey: true, altKey: true }));
    await act(() => vi.runAllTimers());
    expect(events).toEqual(["go to A", "next edge"]);
  } finally {
    await act(() => root.unmount());
    node.remove();
    host.remove();
    paletteHost.reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("keeps the keyboard's highlighted command when the canvas context republishes", async () => {
  source.commands = ["First", "Second", "Third"].map((label) => ({
    id: `action:${label.toLowerCase()}`,
    label,
    group: "actions",
    idle: true,
  }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(<PaletteDialog view="canvas" diagrams={[]} onOpenDiagram={() => {}} onClose={() => {}} />),
    );
    const input = document.querySelector<HTMLInputElement>('[data-testid="command-input"]');
    if (!input) throw new Error("Missing palette search");
    const active = (id: string) =>
      document.querySelector(`[data-testid="command-item-action:${id}"]`)?.getAttribute("data-active");
    await act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(active("second")).toBe("true");
    await act(() => {
      publish("session", { run: () => {} });
    });
    expect(active("second")).toBe("true");
    await act(() => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      if (!setValue) throw new Error("Missing native text setter");
      setValue.call(input, "First");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(active("first")).toBe("true");
  } finally {
    await act(() => root.unmount());
    host.remove();
    paletteHost.reset();
    vi.unstubAllGlobals();
  }
});

it("retains a moved command by identity, runs its refreshed action, and falls back when it disappears", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  const oldAction = vi.fn();
  const refreshedAction = vi.fn();
  source.commands = ["First", "Second", "Third"].map((label) => ({
    id: `action:${label.toLowerCase()}`,
    label,
    group: "actions",
    idle: true,
    run: oldAction,
  }));
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(<PaletteDialog view="canvas" diagrams={[]} onOpenDiagram={() => {}} onClose={() => {}} />),
    );
    const input = document.querySelector<HTMLInputElement>('[data-testid="command-input"]')!;
    const active = () =>
      [...document.querySelectorAll('[data-testid^="command-item-"]')]
        .find((item) => item.getAttribute("data-active") === "true")
        ?.getAttribute("data-testid");
    const key = async (key: string) =>
      act(() => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    await key("ArrowDown");
    expect(active()).toBe("command-item-action:second");
    await act(() => {
      source.commands = [
        source.commands[2],
        source.commands[0],
        { ...source.commands[1], label: "Second refreshed", run: refreshedAction },
      ];
      publish("session", { run: () => {} });
    });
    expect(active()).toBe("command-item-action:second");
    await key("Enter");
    await act(() => vi.runAllTimers());
    expect(refreshedAction).toHaveBeenCalledOnce();
    expect(oldAction).not.toHaveBeenCalled();
    await act(() => {
      source.commands = source.commands.filter((command) => command.id !== "action:second");
      publish("session", { run: () => {} });
    });
    expect(active()).toBe("command-item-action:third");
  } finally {
    await act(() => root.unmount());
    host.remove();
    paletteHost.reset();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
