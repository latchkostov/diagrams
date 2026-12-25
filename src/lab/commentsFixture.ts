import type { DiagramFile } from "../model/types";

/**
 * Review comments on a small online shop: two open threads on one service, one on a connection, a boundary, a note and
 * a place, a resolved one, one whose component was deleted, and text a careless page would run or link.
 */
export function commentsFixture(): DiagramFile {
  const at = (hours: number) => new Date(Date.UTC(2026, 10, 2, 9) + hours * 3_600_000).toISOString();
  const said = (id: string, by: string, hours: number, text: string) => ({ id, by, time: at(hours), text });
  return {
    format: "diagrams/v1",
    title: "Corner shop",
    groups: [{ id: "backend", label: "Backend", x: 300, y: -20, width: 600, height: 330 }],
    nodes: [
      { id: "shop", stencil: "generic.service", label: "Web shop", x: 0, y: 120 },
      {
        id: "orders",
        stencil: "generic.service",
        label: "Orders",
        description: "Takes every order.",
        x: 340,
        y: 120,
        group: "backend",
      },
      { id: "stock", stencil: "generic.service", label: "Stock", x: 680, y: 40, group: "backend" },
      { id: "db", stencil: "postgres", label: "Orders DB", x: 680, y: 200, group: "backend" },
    ],
    edges: [
      { id: "place", from: "shop", to: "orders", kind: "sync", label: "Place order" },
      { id: "reserve", from: "orders", to: "stock", kind: "sync" },
      { id: "store", from: "orders", to: "db", kind: "sync" },
    ],
    annotations: [{ id: "note-1", kind: "note", text: "Peak: Saturday morning", x: 0, y: 300, width: 200, height: 90 }],
    comments: [
      {
        id: "t-retry",
        target: "orders",
        targetName: "Orders",
        messages: [
          said("m-1", "Mira", 0, "What happens here when Stock is slow? I'd expect a timeout."),
          said("m-2", "Jonas", 2, "Nothing yet. See https://example.com/timeouts (section 2)."),
        ],
      },
      {
        id: "t-size",
        target: "orders",
        targetName: "Orders",
        messages: [said("m-3", "Ade", 3, "Two replicas won't be enough on Saturdays.")],
      },
      {
        id: "t-edge",
        target: "place",
        targetName: "Place order",
        messages: [said("m-4", "Mira", 4, "Could this be a queue?")],
      },
      {
        id: "t-group",
        target: "backend",
        targetName: "Backend",
        messages: [said("m-5", "Ade", 5, "Who's on call for these?")],
      },
      {
        id: "t-place",
        x: 340,
        y: 340,
        messages: [said("m-6", "Jonas", 6, "Room here for the payment provider.")],
      },
      {
        id: "t-hostile",
        target: "db",
        targetName: "Orders DB",
        messages: [
          said(
            "m-7",
            "<b>Eve</b>",
            7,
            "<img src=x onerror=alert(1)> javascript:alert(1) https://bank.example@evil.example/ ",
          ),
        ],
      },
      {
        id: "t-done",
        target: "shop",
        targetName: "Web shop",
        status: { resolved: true, by: "Jonas", time: at(9) },
        messages: [said("m-8", "Mira", 1, "Name this after the product?"), said("m-9", "Jonas", 8, "Done.")],
      },
      {
        id: "t-gone",
        target: "legacy",
        targetName: "Legacy till",
        messages: [said("m-10", "Ade", 1, "Can we drop this one?")],
      },
    ],
  };
}
