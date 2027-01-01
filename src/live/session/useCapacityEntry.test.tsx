import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { t } from "../../i18n";
import * as toasts from "../../interop/ui/toast";
import { routingFixture } from "../../lab/routingFixture";
import { editorHarness } from "../../test/editorHarness";
import * as edits from "../liveEdits";
import type { AskEdit } from "./edits";
import { useCapacityEntry } from "./useCapacityInputs";

afterEach(() => vi.restoreAllMocks());

/** "Traffic into Search" in the Capacity panel, on the real editor. */
function panel(broken: boolean) {
  const d = routingFixture();
  // Another person deleted the connection while the gateway's table named it: every new card is refused.
  if (broken) d.edges = d.edges.filter((e) => e.id !== "kong-orders");
  const h = editorHarness(d);
  const history = Object.assign(h.deps.history, { begin: vi.fn(), end: vi.fn() });
  const flash = vi.fn();
  const camera = { dispatch: vi.fn() };
  const interaction = { dispatch: vi.fn() };
  let entry!: ReturnType<typeof useCapacityEntry>;
  function Panel() {
    entry = useCapacityEntry({
      editor: h.api,
      store: { getState: () => ({ nodeLookup: new Map() }) },
      session: { flash },
      camera,
      interaction,
      // The panel that offers the button has downloaded the edit by the time anyone presses it.
      askEdit: ((_request, edit) => edit(edits, () => true)) satisfies AskEdit,
    } as unknown as Parameters<typeof useCapacityEntry>[0]);
    return null;
  }
  renderToStaticMarkup(<Panel />);
  return { ...h, history, flash, camera, interaction, add: () => entry.addEntry("search") };
}
const dangling = (h: ReturnType<typeof panel>) =>
  h.edges().filter((e) => [e.source, e.target].some((id) => !h.nodes().some((n) => n.id === id)));

it("adds a source with its name and its line, and points at its rate", () => {
  const h = panel(false);
  h.add();
  const line = h.edges().at(-1)!;
  expect(h.nodes().find((n) => n.id === line.source)!.data).toMatchObject({ label: t("liveSession.incomingTraffic") });
  expect(line.target).toBe("search");
  expect(h.flash).toHaveBeenCalledOnce();
  expect(h.camera.dispatch).toHaveBeenCalledOnce();
  expect(h.interaction.dispatch).toHaveBeenCalledWith(
    expect.objectContaining({ field: `capacity-rate-${line.source}` }),
  );
});

it("makes nothing and points at nothing when the diagram refuses the card, and adds it whole once repaired", async () => {
  const toast = vi.spyOn(toasts, "notify").mockImplementation(() => 0);
  const h = panel(true);
  const [nodes, edges] = [h.nodes(), h.edges()];
  h.add();
  await vi.dynamicImportSettled();
  expect(dangling(h)).toEqual([]);
  expect([h.nodes(), h.edges()]).toEqual([nodes, edges]);
  for (const call of [h.flash, h.camera.dispatch, h.interaction.dispatch, h.history.begin])
    expect(call).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledOnce();

  toast.mock.calls[0][1]!.action!.run();
  expect(toast).toHaveBeenCalledOnce();
  const line = h.edges().at(-1)!;
  expect(h.nodes()).toHaveLength(nodes.length + 1);
  expect(h.nodes().find((n) => n.id === line.source)!.data).toMatchObject({ label: t("liveSession.incomingTraffic") });
  expect(line.target).toBe("search");
  expect(dangling(h)).toEqual([]);
  expect(h.interaction.dispatch).toHaveBeenCalledOnce();
});
