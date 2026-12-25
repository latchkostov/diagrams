// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { LiveUi } from "../../live/context";
import { planningHost } from "../../live/planningHost";
import { endpointFixture } from "../../lab/endpointFixture";
import { endpointChoice } from "../../editor/endpointChoice";
import type { EditorApi } from "../../editor/types";
import type { Simulation } from "../../model/types";
import { EndpointField } from "./EndpointField";

it("uses the current render after saving a Live draft and locks again during slow motion", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const original = endpointFixture();
  const sim: Simulation = { id: "run", title: original.title, traffic: [] };
  const saved = { ...original, simulations: [sim] };
  let current: Simulation | null = sim;
  const listeners = new Set<() => void>();
  const live = (active: boolean) =>
    ({
      controller: {
        getState: () => ({ simulation: current }),
        documentWaits: () => false,
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      slowmo: { active },
    }) as unknown as LiveUi;
  const editor = {
    getDiagram: () => original,
    getEdge: () => original.edges[0],
    getNode: () => original.nodes[0],
  } as unknown as EditorApi;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const field = () => host.querySelector<HTMLButtonElement>('[data-testid="inspector-field-endpoint"]')!;
  const render = (diagram = original) =>
    act(() =>
      root.render(
        <EndpointField editor={editor} readDiagram={() => diagram} choice={endpointChoice(diagram, "lookup")!} />,
      ),
    );
  let release = planningHost.publish(live(false));
  try {
    await render();
    expect(field().disabled).toBe(true);
    await render(saved);
    expect(field().disabled).toBe(false);
    current = { ...sim, durationMs: 3000 };
    await act(() => {
      for (const update of listeners) update();
    });
    expect(field().disabled).toBe(true);
    current = null;
    await act(() => {
      for (const update of listeners) update();
    });
    expect(field().disabled).toBe(false);
    await act(() => {
      release();
      release = planningHost.publish(live(true));
    });
    expect(field().disabled).toBe(true);
  } finally {
    await act(() => root.unmount());
    release();
    host.remove();
    vi.unstubAllGlobals();
  }
});
