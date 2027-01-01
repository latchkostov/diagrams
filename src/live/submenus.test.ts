import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "../i18n";
import type { ActionContext, MenuItem } from "../editor/actions";
import type { LiveActionsHost } from "./liveActions";

// The live submenus download when a menu opens: what a menu and the palette show meanwhile, and after a failure.

const net = vi.hoisted(() => ({
  pending: [] as { resolve: () => void; reject: () => void }[],
  notify: vi.fn((_text: string, _options: { action: { run(): void }; onDismiss(): void }) => 1),
  dismiss: vi.fn(),
}));
vi.mock("../interop/ui/toast", () => ({ notify: net.notify, toast: { dismiss: net.dismiss } }));
vi.mock("./liveSubmenus", () => ({
  liveSubmenus: (_host: unknown, which: string) => [{ type: "item", id: `sim.${which}:row`, label: which }],
}));
vi.mock("../lib/lazyLoad", async (original) => {
  const real = await original<typeof import("../lib/lazyLoad")>();
  return {
    ...real,
    loadOnce: <T>(load: () => Promise<T>) =>
      real.loadOnce(async () => {
        await new Promise<void>((resolve, reject) =>
          net.pending.push({ resolve, reject: () => reject(new Error("offline")) }),
        );
        return load();
      }),
  };
});
const host = {} as LiveActionsHost;
const menu = { target: "node", nodeId: "n" } as ActionContext;
const palette = { ...menu, surface: "palette" } as ActionContext;
const load = async () => {
  const { lazySubmenus, preloadLiveSubmenus, openLivePalette, forgetLiveSubmenus } = await import("./submenus");
  const { actionRegistry } = await import("../editor/actions");
  const rows = (ctx: ActionContext) => lazySubmenus(host, "fault", ctx) as MenuItem[];
  return { rows, preloadLiveSubmenus, openLivePalette, forgetLiveSubmenus, refreshed: actionRegistry.refreshed };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
beforeEach(() => {
  vi.resetModules();
  net.pending = [];
});
afterEach(() => void net.notify.mockClear());

it("a menu shows its submenu loading, then what it lists", async () => {
  const { rows, refreshed } = await load();
  expect(rows(menu)).toMatchObject([{ id: "sim.fault:loading", disabled: true, loading: true }]);
  rows(menu);
  expect(net.pending).toHaveLength(1);
  net.pending[0].resolve();
  await vi.waitFor(() => expect(refreshed()).toBe(1));
  expect(rows(menu)).toMatchObject([{ id: "sim.fault:row" }]);
  expect(rows(palette)).toMatchObject([{ id: "sim.fault:row" }]);
});

it("a failed download offers Retry in the submenu, without a toast; the next menu tries again", async () => {
  const { rows, refreshed, preloadLiveSubmenus } = await load();
  preloadLiveSubmenus();
  net.pending[0].reject();
  await vi.waitFor(() => expect(refreshed()).toBe(1));
  const [retry] = rows(menu);
  // The row says what failed too: it is what a screen reader reads out.
  expect(retry).toMatchObject({ label: "Retry", hint: t("ai.loadFailed"), disabled: false });
  // Reading the rows again isn't another attempt.
  expect(net.pending).toHaveLength(1);
  expect(net.notify).not.toHaveBeenCalled();
  retry.run?.();
  // The open menu says so.
  expect(refreshed()).toBe(2);
  expect(rows(menu)).toMatchObject([{ disabled: true }]);
  net.pending[1].resolve();
  await vi.waitFor(() => expect(rows(menu)).toMatchObject([{ id: "sim.fault:row" }]));
});

it("the palette leaves out what isn't here, and a toast offers Retry for as long as Live is open", async () => {
  const { rows, refreshed, forgetLiveSubmenus } = await load();
  expect(rows(palette)).toEqual([]);
  net.pending[0].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(1));
  expect(rows(palette)).toEqual([]);
  expect(net.pending).toHaveLength(1);
  net.notify.mock.calls[0][1].action.run();
  net.pending[1].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(2));
  forgetLiveSubmenus();
  net.notify.mock.calls[1][1].action.run();
  await settle();
  expect(net.pending).toHaveLength(2);
  expect(refreshed()).toBe(2);
});

it("the palette asks only by listing them, and once: closing it takes the wish and the offer back", async () => {
  const { rows, refreshed, openLivePalette } = await load();
  openLivePalette()();
  expect(net.pending).toHaveLength(0);

  // Opened on something with submenus: its first list is drawn just before it says so.
  rows(palette);
  const close = openLivePalette();
  net.pending[0].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(1));
  rows(palette);
  // Dismissed, it doesn't come back with the next change on the canvas.
  net.notify.mock.calls[0][1].onDismiss();
  rows(palette);
  rows(palette);
  expect(net.pending).toHaveLength(1);
  close();

  // The next time it opens tries again. Closed before that fails, nobody is told.
  rows(palette);
  expect(net.pending).toHaveLength(2);
  openLivePalette()();
  net.pending[1].reject();
  await vi.waitFor(() => expect(refreshed()).toBe(2));
  expect(net.notify).toHaveBeenCalledTimes(1);

  rows(palette);
  net.pending[2].resolve();
  await vi.waitFor(() => expect(rows(palette)).toMatchObject([{ id: "sim.fault:row" }]));
});

it("a menu after the palette keeps its failure to itself, for as long as it is open", async () => {
  const { rows, refreshed, preloadLiveSubmenus } = await load();
  rows(palette);
  net.pending[0].reject();
  await vi.waitFor(() => expect(net.notify).toHaveBeenCalledTimes(1));
  preloadLiveSubmenus();
  net.pending[1].reject();
  await vi.waitFor(() => expect(refreshed()).toBe(2));
  expect(net.notify).toHaveBeenCalledTimes(1);
  // No timer takes the row back to loading.
  vi.useFakeTimers();
  vi.advanceTimersByTime(60_000);
  vi.useRealTimers();
  expect(rows(menu)).toMatchObject([{ label: "Retry", disabled: false }]);
  expect(net.pending).toHaveLength(2);
});
