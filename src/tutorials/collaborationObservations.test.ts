import { expect, it, vi } from "vitest";
import { RoomLifecycle } from "../collab/room/lifecycle";
import { memoryTabRoom } from "../collab/room/tabRoom";
import { seededBytes } from "../collab/random";
import { FakeClock } from "../collab/clock";
import { MemoryNetwork } from "../collab/transport/memory";
import { newRoom } from "../collab/keys";
import { formatRoomLink } from "../collab/link";
import type { CollabTransport } from "../collab/transport/types";
import { cancelNavigationWorkOutside, cancelObservedWork, observationPorts } from "../lib/observations";

const context = vi.hoisted(() => ({ current: { documentId: "first", identity: {} } }));
vi.mock("../palette/observationSource", () => ({ currentObservationSource: () => context.current }));

it("membership follows the mounted room editor and never whichever unrelated canvas is current", async () => {
  const net = new MemoryNetwork();
  const room = new RoomLifecycle({
    transport: () => net.connect(),
    tab: memoryTabRoom(),
    random: seededBytes(50),
    signedRooms: false,
    library: {
      create: () => "copy",
      save: () => true,
      read: () => undefined,
      privacy: () => ({}),
      markPrivate() {},
      watch: () => () => {},
    },
  });
  const events: unknown[] = [];
  const stop = observationPorts.collaboration.subscribe((event) => events.push(event));
  const initiating = context.current;
  const stopHandoff = room.subscribe(() => {
    if (room.getSnapshot().open?.ready) cancelObservedWork(initiating);
  });
  try {
    const opened = await room.start({
      slug: "original",
      diagram: { format: "diagrams/v1", title: "", nodes: [], edges: [] },
    });
    const mounted = { documentId: "room-copy", identity: {} };
    opened!.editor.observe?.(mounted);
    expect(events).toEqual([{ ...mounted, status: "joined", role: "creator" }]);
    const remounted = { ...mounted, identity: {} };
    opened!.editor.observe!(remounted);
    context.current = { documentId: "unrelated", identity: {} };
    await room.leave();
    expect(events.at(-1)).toEqual({ ...remounted, status: "left", role: "creator" });
    opened!.editor.observe!(context.current);
    expect(events).toHaveLength(3);
  } finally {
    stopHandoff();
    stop();
    await room.leave();
  }
});

it("cancelling a superseded join cannot cancel the new document's join", async () => {
  const pending: ((error: Error) => void)[] = [];
  const transport = vi.fn(() => new Promise<CollabTransport>((_, reject) => pending.push(reject)));
  const room = new RoomLifecycle({
    transport,
    tab: memoryTabRoom(),
    random: seededBytes(1),
    signedRooms: false,
    library: {
      create: () => "copy",
      save: () => true,
      read: () => undefined,
      privacy: () => ({}),
      markPrivate: () => {},
      watch: () => () => {},
    },
  });
  const diagram = { format: "diagrams/v1" as const, title: "", nodes: [], edges: [] };
  const firstSource = context.current;
  const first = room.start({ slug: "first", diagram });
  await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(1));
  context.current = { documentId: "second", identity: {} };
  const second = room.start({ slug: "second", diagram });
  try {
    await vi.waitFor(() => expect(transport).toHaveBeenCalledTimes(2));
    cancelObservedWork(firstSource);
    expect(room.getSnapshot().opening).toBe("creator");
  } finally {
    pending.forEach((reject) => reject(new Error("End test")));
    await Promise.all([first, second]);
    await room.leave();
  }
});

it("navigation cancels a join that has a transport but still waits for its peer's document", async () => {
  const net = new MemoryNetwork();
  const room = new RoomLifecycle({
    transport: () => net.connect(),
    tab: memoryTabRoom(),
    random: seededBytes(10),
    signedRooms: false,
    clock: new FakeClock(),
    library: {
      create: () => "copy",
      save: () => true,
      read: () => undefined,
      privacy: () => ({}),
      markPrivate: () => {},
      watch: () => () => {},
    },
  });
  const url = new URL(formatRoomLink("https://example.test/", newRoom(seededBytes(11))));
  room.readAddress({ hash: url.hash, pathname: url.pathname, search: url.search }, { state: null, replaceState() {} });
  try {
    const waiting = await room.accept();
    expect(waiting?.ready).toBe(false);
    expect(room.getSnapshot().open).toBeDefined();
    cancelNavigationWorkOutside(context.current.documentId);
    expect(room.getSnapshot().open).toBeDefined();
    cancelNavigationWorkOutside("another-document");
    await vi.waitFor(() => expect(room.getSnapshot().open).toBeUndefined());
  } finally {
    await room.leave();
  }
});
