// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import type { ReactNode } from "react";
import { StencilAbout } from "./StencilAbout";
import { StencilDrawer } from "../gallery/StencilDrawer";
import { STENCIL_EDUCATION } from "../stencils/education";
import { getStencil } from "../stencils/registry";

const render = (node: ReactNode) => {
  const host = document.createElement("div");
  const root = createRoot(host);
  flushSync(() => root.render(node));
  return {
    host,
    unmount: () => flushSync(() => root.unmount()),
  };
};

const byTestId = (host: HTMLElement, id: string) => host.querySelector(`[data-testid="${id}"]`);

describe("StencilAbout", () => {
  it("renders all three labelled education sections for a covered stencil", () => {
    const { host, unmount } = render(<StencilAbout stencilId="kafka.topic" testIdPrefix="inspector" />);
    try {
      const entry = STENCIL_EDUCATION["kafka.topic"];
      expect(byTestId(host, "inspector-about-content")).toBeTruthy();
      expect(byTestId(host, "inspector-about-does")?.querySelector("dt")?.textContent).toBe("What it does");
      expect(byTestId(host, "inspector-about-does")?.querySelector("dd")?.textContent).toBe(entry.does());
      expect(byTestId(host, "inspector-about-limits")?.querySelector("dt")?.textContent).toBe("What limits it");
      expect(byTestId(host, "inspector-about-limits")?.querySelector("dd")?.textContent).toBe(entry.limits());
      expect(byTestId(host, "inspector-about-fix")?.querySelector("dt")?.textContent).toBe("How to fix problems");
      expect(byTestId(host, "inspector-about-fix")?.querySelector("dd")?.textContent).toBe(entry.fix());
    } finally {
      unmount();
    }
  });

  it("falls back to the base entry for an inherited vendor stencil", () => {
    const { host, unmount } = render(<StencilAbout stencilId="square" testIdPrefix="drawer" />);
    try {
      const base = STENCIL_EDUCATION["generic.external-api"];
      expect(byTestId(host, "drawer-about-does")?.querySelector("dd")?.textContent).toBe(base.does());
      expect(byTestId(host, "drawer-about-limits")?.querySelector("dd")?.textContent).toBe(base.limits());
      expect(byTestId(host, "drawer-about-fix")?.querySelector("dd")?.textContent).toBe(base.fix());
    } finally {
      unmount();
    }
  });

  it("renders nothing for a stencil without an education entry", () => {
    const { host, unmount } = render(<StencilAbout stencilId="generic.unknown" testIdPrefix="inspector" />);
    try {
      expect(host.innerHTML).toBe("");
    } finally {
      unmount();
    }
  });

  it("renders the About section inside StencilDrawer only when education exists", async () => {
    const noop = () => {};
    const covered = render(
      <StencilDrawer
        stencil={getStencil("aws.sqs")}
        index={0}
        total={1}
        onStep={noop}
        onClose={noop}
        onAdd={noop}
        onNewDiagram={noop}
        onCopy={noop}
        onCopyJson={noop}
      />,
    );
    try {
      expect(byTestId(covered.host, "drawer-about")?.querySelector("h3")?.textContent).toBe("About");
      // The rest of the drawer doesn't wait for the guide's download.
      expect(byTestId(covered.host, "drawer-about-loading")?.getAttribute("role")).toBe("status");
      expect(byTestId(covered.host, "drawer-copy-id")).toBeTruthy();
      await vi.waitFor(() => expect(byTestId(covered.host, "drawer-about-content")).toBeTruthy(), 10_000);
      expect(byTestId(covered.host, "drawer-about-limits")?.querySelector("dd")?.textContent).toBe(
        STENCIL_EDUCATION["aws.sqs"].limits(),
      );
    } finally {
      covered.unmount();
    }

    const uncovered = render(
      <StencilDrawer
        stencil={getStencil("generic.unknown")}
        index={0}
        total={1}
        onStep={noop}
        onClose={noop}
        onAdd={noop}
        onNewDiagram={noop}
        onCopy={noop}
        onCopyJson={noop}
      />,
    );
    try {
      expect(byTestId(uncovered.host, "drawer-about")).toBeNull();
    } finally {
      uncovered.unmount();
    }
  });
});
