// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { CopyNotice } from "./CopyNotice";

vi.mock("./copyNoticePlace", () => {
  throw new Error("offline");
});

it("says its words at once, as a status, whether or not its placement ever loads", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const box = document.body.appendChild(document.createElement("div"));
  const root = createRoot(box);
  act(() => root.render(<CopyNotice text="Copied" />));
  const notice = box.querySelector('[data-testid="example-copy-notice"]')!;
  expect(notice.getAttribute("role")).toBe("status");
  expect(notice.textContent).toBe("Copied");
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(notice.isConnected && notice.textContent).toBe("Copied");
  act(() => root.unmount());
  box.remove();
});
