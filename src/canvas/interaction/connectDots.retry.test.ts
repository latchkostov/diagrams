// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { toast } from "../../interop/ui/toastRuntime";
import { requestDots } from "./connectDots";

const state = vi.hoisted(() => ({ online: false }));
vi.mock("./connectTarget", () => {
  if (!state.online) throw new Error("offline");
  return {};
});
afterEach(() => toast.dismiss());

it("a gesture whose dots arrive takes an earlier gesture's failure toast away", async () => {
  requestDots();
  await vi.waitFor(() => expect(toast.current).toBeNull());
  requestDots(true);
  await vi.waitFor(() => expect(toast.current?.action?.testId).toBe("lazy-load-retry"));
  state.online = true;
  requestDots(true);
  await vi.waitFor(() => expect(toast.current).toBeNull());
});
