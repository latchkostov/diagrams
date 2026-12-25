// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlow } from "@xyflow/react";
import { expect, it } from "vitest";
import type { RoomPresence } from "../editor/room";
import { PresenceLayer } from "./PresenceLayer";

it("rings a card once per person, however many different things in it they selected", async () => {
  const peer = (alias: string, ...selection: string[]) => ({
    sender: alias,
    alias,
    colour: "#123456",
    selection,
    cursorHideIn: 0,
  });
  const presence = {
    subscribe: () => () => {},
    revision: () => 0,
    peers: () => [peer("Ada", "api", "db"), peer("Ben", "db"), peer("Cy", "web", "api")],
  } as unknown as RoomPresence;
  const cardOf = new Map([
    ["api", "core"],
    ["db", "core"],
  ]);
  const at = (id: string, x: number) => ({ id, position: { x, y: 0 }, data: {}, width: 300, height: 100 });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () =>
    root.render(
      <ReactFlow nodes={[at("group:core", 0), at("web", 500)]}>
        <PresenceLayer presence={presence} onChange={() => {}} cardOf={cardOf} />
      </ReactFlow>,
    ),
  );
  const items = [...host.querySelectorAll(".presence-item")].map((el) => [
    el.getAttribute("data-testid"),
    [...el.querySelectorAll('[data-testid="presence-ring"]')].map((r) => r.getAttribute("data-peer")).join(),
    [...el.querySelectorAll(".presence-tag")].map((r) => r.textContent).join(),
  ]);
  expect(items).toEqual([
    ["presence-outline-group:core", "Ada,Ben,Cy", "Ada,Ben"],
    ["presence-outline-web", "Cy", "Cy"],
  ]);
  act(() => root.unmount());
  host.remove();
});
