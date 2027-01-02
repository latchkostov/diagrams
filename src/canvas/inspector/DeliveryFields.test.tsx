// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DeliveryFields } from "./DeliveryFields";
import { NodeSimulation } from "./SimulationFields";
import type { EditorApi } from "../../editor/types";
import { t } from "../../i18n";

vi.mock("../../planning/lazy", () => ({
  AdmissionFields: () => null,
  AutoscalingFields: ({ children }: { children: ReactNode }) => children,
}));

it("shows the vendor's failure policy as the default, and sets or clears an authored one", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  const set = vi.fn();
  const render = (stencil: string, props: Record<string, unknown> = {}) =>
    act(() =>
      root.render(
        <DeliveryFields stencil={stencil} simRole="stream" planning={{ revision: "p4-w2" }} props={props} set={set} />,
      ),
    );
  const select = () => host.querySelector<HTMLSelectElement>('[data-testid="inspector-field-deadLetter"]')!;
  const redelivery = () => host.querySelector<HTMLInputElement>('[data-testid="inspector-field-redeliveryMs"]')!;
  try {
    await render("kafka.topic");
    expect(select().value).toBe("");
    expect(select().options[0].textContent).toBe(t("inspector.vendorDefault", { mode: t("inspector.deadLetterSkip") }));
    expect(redelivery().placeholder).toBe("0");

    await act(() => {
      select().value = "route";
      select().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(set).toHaveBeenLastCalledWith({ deadLetter: "route" });

    await render("kafka.topic", { deadLetter: "route" });
    expect(select().value).toBe("route");
    await act(() => {
      select().value = "";
      select().dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(set).toHaveBeenLastCalledWith({ deadLetter: undefined });

    // SQS's default is redrive with a 30 s visibility timeout.
    await render("aws.sqs");
    expect(select().options[0].textContent).toBe(
      t("inspector.vendorDefault", { mode: t("inspector.deadLetterRedrive") }),
    );
    expect(redelivery().placeholder).toBe("30000");
  } finally {
    await act(() => root.unmount());
  }
});

it("the inspector offers a broker's failure policy only from p4", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const [title, topic] = ["Logs", "orders"];
  const host = document.createElement("div"),
    root = createRoot(host);
  const shows = async (revision: "p3-w3" | "p4-w2", stencil = "kafka.topic") => {
    const diagram = {
      format: "diagrams/v2" as const,
      planning: { revision },
      title,
      nodes: [{ id: "k", stencil, label: topic, x: 0, y: 0 }],
      edges: [],
    };
    await act(() =>
      root.render(
        <NodeSimulation
          nodeId="k"
          stencil={stencil}
          editor={
            {
              getDiagram: () => diagram,
              getNode: (id: string) => diagram.nodes.find((n) => n.id === id),
              setNodeProps: vi.fn(),
            } as unknown as EditorApi
          }
          meta={{ title, planning: { revision } }}
          props={{}}
          routed={false}
          router={false}
          mixer={false}
          routing={null}
          reveal={1}
        />,
      ),
    );
    return !!host.querySelector('[data-testid="inspector-field-deadLetter"]');
  };
  try {
    expect(await shows("p4-w2")).toBe(true);
    expect(host.querySelector('[data-testid="inspector-unit-redeliveryMs"]')).not.toBeNull();
    expect(await shows("p3-w3")).toBe(false);
    expect(await shows("p4-w2", "generic.service")).toBe(false);
  } finally {
    await act(() => root.unmount());
  }
});

it("a p4 document neither offers nor keeps p4-w2's skip policy", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div"),
    root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <DeliveryFields
          stencil="kafka.topic"
          simRole="stream"
          planning={{ revision: "p4" }}
          props={{ deadLetter: "skip" }}
          set={vi.fn()}
        />,
      ),
    );
    const select = host.querySelector<HTMLSelectElement>('[data-testid="inspector-field-deadLetter"]')!;
    expect([...select.options].map((o) => o.value)).toEqual(["", "route", "built-in", "redrive"]);
    // An authored skip doesn't run at p4, so the select shows the default it falls back to.
    expect(select.value).toBe("");
    expect(select.options[0].textContent).toBe(t("inspector.vendorDefault", { mode: t("inspector.deadLetterRoute") }));
  } finally {
    await act(() => root.unmount());
  }
});
