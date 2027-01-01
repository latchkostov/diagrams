import "./cachePurgeAnnouncement";
import "../sim/cache/cacheRuntime";
import { cacheFixture } from "../lab/cacheFixture";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import type { DiagramFile } from "../model/types";
import type { EditorApi } from "../editor/types";
import { ActionRegistry, type ActionContext, type MenuItem, type MenuNode } from "../editor/actions";
import { actionCommands } from "../palette/sources";
import { LiveController } from "./controller";
import { liveActions, type LiveActionsHost } from "./liveActions";
import { liveSubmenus } from "./liveSubmenus";
import { faultDrillFixture } from "../lab/faultDrillFixture";
import { deployKind } from "../model/deploy";
import { loadScaling } from "../sim/scalingBridge";

const diagram = JSON.parse(readFileSync("src/examples/kafka-order-pipeline.json", "utf8")) as DiagramFile;
const items = (rows: MenuNode[]): MenuItem[] =>
  rows.flatMap((r) => (r.type === "item" ? [r, ...items(r.children ?? [])] : []));

const EXIT_SLOW_MOTION_HINT = "Exit slow motion (Esc) first";

describe("live actions on what joins the run later", () => {
  it("are there from its moment on, for the component and for its connections", () => {
    const node = (id: string, stencil: string) => ({ id, stencil, label: id, x: 0, y: 0 });
    const shop = {
      format: "diagrams/v2",
      title: "Shop",
      nodes: [node("src", "client.user"), node("bus", "kafka.topic")],
      edges: [{ id: "in", from: "src", to: "bus", kind: "async" }],
    } as DiagramFile;
    const controller = new LiveController(shop);
    controller.selectSimulation({
      id: "s",
      title: "S",
      durationMs: 20_000,
      traffic: [{ id: "a", node: "src", shape: { kind: "constant", ratePerSec: 5, durationMs: 20_000 } }],
    });
    controller.seek(10_000);
    const joined = controller.updateDiagram({
      ...shop,
      nodes: [...shop.nodes, node("worker", "service.dotnet")],
      edges: [...shop.edges, { id: "out", from: "bus", to: "worker", kind: "async" }],
    } as DiagramFile);
    expect(joined).toBe("joined");
    const registry = new ActionRegistry();
    registry.register(
      liveActions(
        { controller, slowMotionActive: () => false, tracing: () => null, messageType: () => "Order" } as never,
        liveSubmenus,
      ),
    );
    const ids = (target: "node" | "edge", id: string) =>
      items(
        registry.build({
          target,
          [`${target}Id`]: id,
          mode: "live",
          surface: "menu",
          selection: { nodeIds: [], edgeIds: [], groupIds: [] },
          editor: {} as EditorApi,
        } as ActionContext),
      ).map((row) => row.id);
    const then = [ids("node", "worker"), ids("edge", "out")];
    expect(then[0]).toEqual(expect.arrayContaining(["sim.inject", "sim.kill", "sim.trace-next", "sim.slowmo-from"]));
    expect(then[1]).toEqual(expect.arrayContaining(["sim.cut-link", "sim.trace"]));
    controller.seek(5000);
    expect([ids("node", "worker"), ids("edge", "out")]).toEqual([[], []]);
    expect(ids("edge", "in")).toContain("sim.cut-link");
    controller.seek(12_000);
    expect([ids("node", "worker"), ids("edge", "out")]).toEqual(then);
  });
});

describe("live action availability during slow motion", () => {
  it.each(["menu", "palette"] as const)(
    "disables engine changes with a hint on %s, preserving read-only actions",
    (surface) => {
      let active = true;
      const controller = new LiveController(diagram);
      const host: LiveActionsHost = {
        controller,
        slowMotionActive: () => active,
        openInject: vi.fn(),
        startStorm: vi.fn(),
        showEvents: vi.fn(),
        trace: vi.fn(),
        tracing: () => null,
        traceNext: vi.fn(),
        traceSlowest: vi.fn(),
        traceDeadLettered: vi.fn(),
        slowMotion: vi.fn(),
        slowMotionTrace: vi.fn(),
        canReplayTrace: () => true,
        endTrace: vi.fn(),
        tracingMessage: () => true,
        flash: vi.fn(),
        messageType: () => "Order",
        openRecord: vi.fn(),
      };
      const registry = new ActionRegistry();
      registry.register(liveActions(host, liveSubmenus));
      const ctx: ActionContext = {
        target: "node",
        nodeId: "payments",
        mode: "live",
        surface,
        selection: { nodeIds: ["payments"], edgeIds: [], groupIds: [] },
        editor: {} as EditorApi,
      };
      const contexts = [ctx, { ...ctx, target: "canvas" as const }];
      const rows = contexts.flatMap((c) => items(registry.build(c)));
      for (const id of [
        "sim.kill",
        "sim.storm",
        "sim.inject",
        "sim.inject:1",
        "sim.pause",
        "sim.failure:0.5",
        "sim.slow:2",
        "sim.concurrency:2",
        "sim.inject-sources",
        "sim.traffic",
        "sim.reset",
      ]) {
        expect(
          rows.find((r) => r.id === id),
          id,
        ).toMatchObject({ disabled: true, hint: EXIT_SLOW_MOTION_HINT });
      }
      for (const id of ["sim.trace-next", "sim.events", "sim.record", "sim.trace-message:next"])
        expect(rows.find((r) => r.id === id)?.disabled, id).not.toBe(true);
      const commands = actionCommands(registry, contexts);
      expect(commands.find((c) => c.id === "action:sim.slow:2")?.label).toBe("Fault › Slow down › 2×");
      expect(commands.find((c) => c.id === "action:sim.failure:0.5")?.label).toBe("Fault › Fail › 50%");
      expect(commands.find((command) => command.id === "action:sim.kill")?.label).toBe("Fault › Take down");
      controller.setNodeStatus("payments", "down");
      expect(actionCommands(registry, contexts).find((command) => command.id === "action:sim.kill")?.label).toBe(
        "Fault › Restore",
      );
      controller.setNodeStatus("payments", "up");
      expect(commands.find((c) => c.id === "action:sim.failure:0.5")).toMatchObject({
        disabled: true,
        hint: EXIT_SLOW_MOTION_HINT,
      });
      expect(commands.find((c) => c.id === "action:sim.record")?.disabled).not.toBe(true);
      active = false;
      for (const c of contexts)
        for (const row of items(registry.build(c))) {
          expect(row.disabled).not.toBe(true);
          expect(row.hint).toBeUndefined();
        }
      controller.dispose();
    },
  );
});

it("keeps faults in one short contextual submenu, with guarded boundary and link restoration", () => {
  let held = false;
  const drill = faultDrillFixture();
  drill.edges.push({ id: "dependency", from: "worker", to: "store", relation: "depends" });
  const controller = new LiveController(drill);
  const host: LiveActionsHost = {
    controller,
    slowMotionActive: () => held,
    openInject: vi.fn(),
    startStorm: vi.fn(),
    showEvents: vi.fn(),
    trace: vi.fn(),
    tracing: () => null,
    traceNext: vi.fn(),
    traceSlowest: vi.fn(),
    traceDeadLettered: vi.fn(),
    slowMotion: vi.fn(),
    slowMotionTrace: vi.fn(),
    canReplayTrace: () => false,
    endTrace: vi.fn(),
    tracingMessage: () => false,
    flash: vi.fn(),
    messageType: () => "Job",
    openRecord: vi.fn(),
  };
  const registry = new ActionRegistry();
  registry.register(liveActions(host, liveSubmenus));
  const base: ActionContext = {
    target: "node",
    nodeId: "worker",
    mode: "live",
    editor: {} as EditorApi,
    selection: { nodeIds: [], edgeIds: [], groupIds: [] },
  };
  for (const ctx of [
    base,
    { ...base, target: "group" as const, groupId: "zone-b" },
    { ...base, target: "edge" as const, edgeId: "request" },
  ]) {
    const rows = registry.build(ctx).filter((r) => r.type === "item");
    const fault = rows.filter((r) => r.id === "sim.fault");
    expect(fault).toHaveLength(1);
    expect(fault[0].children!.length).toBeLessThanOrEqual(6);
    expect(rows.some((r) => ["sim.kill", "sim.slow", "sim.failure"].includes(r.id))).toBe(false);
    expect(items(registry.build({ ...ctx, mode: "edit" })).some((r) => r.id === "sim.fault")).toBe(false);
  }
  const boundary = { ...base, target: "group" as const, groupId: "zone-b" };
  held = true;
  const denied = items(registry.build(boundary)).find((r) => r.id === "sim.boundary-down")!;
  expect(denied.disabled).toBe(true);
  denied.run!();
  expect(controller.snapshot().nodes.worker.status).toBe("up");
  held = false;
  items(registry.build(boundary)).find((r) => r.id === "sim.boundary-down")!.run!();
  expect(controller.snapshot().nodes.worker.status).toBe("down");
  expect(items(registry.build(boundary)).find((r) => r.id === "sim.boundary-down")!.label).toBe("Restore");
  controller.setNodeStatus("worker", "down");
  const memberRestore = items(registry.build(base)).find((r) => r.id === "sim.kill")!;
  expect(memberRestore).toMatchObject({ disabled: true, hint: "Restore Zone b first." });
  memberRestore.run!();
  items(registry.build(boundary)).find((r) => r.id === "sim.boundary-down")!.run!();
  expect(controller.snapshot().nodes.worker.status).toBe("down");
  const actionsFor = (edgeId: string) => items(registry.build({ ...base, target: "edge", edgeId }));
  expect(actionsFor("dependency").some((r) => r.id === "sim.fault")).toBe(false);
  // Both the cross-zone request and the write within Zone b carry traffic.
  for (const edgeId of ["request", "write"]) {
    const toggle = () => actionsFor(edgeId).find((r) => r.id === "sim.cut-link")!;
    expect(toggle().label).toBe("Cut link");
    toggle().run!();
    expect(toggle().label).toBe("Restore link");
    toggle().run!();
    expect(toggle().label).toBe("Cut link");
  }
  controller.dispose();
});

it.each(["menu", "palette"] as const)(
  "rechecks enclosing outages when an already-open %s Restore action runs",
  (surface) => {
    const controller = new LiveController(faultDrillFixture());
    const host: LiveActionsHost = {
      controller,
      slowMotionActive: () => false,
      openInject: vi.fn(),
      startStorm: vi.fn(),
      showEvents: vi.fn(),
      trace: vi.fn(),
      tracing: () => null,
      traceNext: vi.fn(),
      traceSlowest: vi.fn(),
      traceDeadLettered: vi.fn(),
      slowMotion: vi.fn(),
      slowMotionTrace: vi.fn(),
      canReplayTrace: () => false,
      endTrace: vi.fn(),
      tracingMessage: () => false,
      flash: vi.fn(),
      messageType: () => "Job",
      openRecord: vi.fn(),
    };
    const registry = new ActionRegistry();
    registry.register(liveActions(host, liveSubmenus));
    try {
      controller.setNodeStatus("worker", "down");
      const restore = items(
        registry.build({
          target: "node",
          nodeId: "worker",
          mode: "live",
          surface,
          editor: {} as EditorApi,
          selection: { nodeIds: ["worker"], edgeIds: [], groupIds: [] },
        }),
      ).find((row) => row.id === "sim.kill")!;
      expect(restore.label).toBe("Restore");
      expect(restore.disabled).not.toBe(true);
      controller.setFault({ kind: "boundary", boundary: "zone-b", down: true });
      restore.run!();
      controller.setFault({ kind: "boundary", boundary: "zone-b", down: false });
      expect(controller.snapshot().nodes.worker.status).toBe("down");
    } finally {
      controller.dispose();
    }
  },
);

it("announces accepted hard, soft, per-rule and deploy purges, including repeated instant actions", async () => {
  const d = cacheFixture();
  d.nodes[1].props!.cache = {
    rules: [{ id: "pages", label: "Pages", match: { types: ["Page"] }, policy: { ttlMs: 1000, keys: 1 } }],
    default: { ttlMs: 1000, keys: 1 },
  };
  const controller = new LiveController(d);
  const announce = vi.fn();
  const host: LiveActionsHost = {
    controller,
    announce,
    slowMotionActive: () => false,
    openInject: vi.fn(),
    startStorm: vi.fn(),
    showEvents: vi.fn(),
    trace: vi.fn(),
    tracing: () => null,
    traceNext: vi.fn(),
    traceSlowest: vi.fn(),
    traceDeadLettered: vi.fn(),
    slowMotion: vi.fn(),
    slowMotionTrace: vi.fn(),
    canReplayTrace: () => false,
    endTrace: vi.fn(),
    tracingMessage: () => false,
    flash: vi.fn(),
    messageType: () => "Page",
    openRecord: vi.fn(),
  };
  const registry = new ActionRegistry();
  registry.register(liveActions(host, liveSubmenus));
  const context: ActionContext = {
    target: "node",
    nodeId: "cache",
    mode: "live",
    editor: {} as EditorApi,
    selection: { nodeIds: ["cache"], edgeIds: [], groupIds: [] },
  };
  try {
    for (const [id, detail] of [
      ["sim.purge:hard:all", "Empty the cache: All rules"],
      ["sim.purge:hard:all", "Empty the cache: All rules"],
      ["sim.purge:soft:rule:pages", "Soft purge: Pages"],
      ["sim.purge:soft:all", "Soft purge: All rules"],
      ["sim.deploy-purge", "Deploy: All rules"],
    ]) {
      const before = announce.mock.calls.length;
      items(registry.build(context)).find((r) => r.id === id)!.run!();
      await vi.waitFor(() => expect(announce).toHaveBeenCalledTimes(before + 1));
      const text = String(announce.mock.lastCall![0]).replace(/[\u2068\u2069]/g, "");
      expect(text).toContain("Edge cache cache purged");
      expect(text).toContain(detail);
    }
    vi.spyOn(controller, "setFault").mockReturnValue(false);
    const before = announce.mock.calls.length;
    items(registry.build(context)).find((r) => r.id === "sim.purge:hard:all")!.run!();
    expect(announce).toHaveBeenCalledTimes(before);
  } finally {
    controller.dispose();
  }
});

it("restores a node a drill took down from its Take down/Restore action, keeping its own status", () => {
  const controller = new LiveController(faultDrillFixture());
  const host: LiveActionsHost = {
    controller,
    slowMotionActive: () => false,
    openInject: vi.fn(),
    startStorm: vi.fn(),
    showEvents: vi.fn(),
    trace: vi.fn(),
    tracing: () => null,
    traceNext: vi.fn(),
    traceSlowest: vi.fn(),
    traceDeadLettered: vi.fn(),
    slowMotion: vi.fn(),
    slowMotionTrace: vi.fn(),
    canReplayTrace: () => false,
    endTrace: vi.fn(),
    tracingMessage: () => false,
    flash: vi.fn(),
    messageType: () => "Job",
    openRecord: vi.fn(),
  };
  const registry = new ActionRegistry();
  registry.register(liveActions(host, liveSubmenus));
  const kill = () =>
    items(
      registry.build({
        target: "node",
        nodeId: "worker",
        mode: "live",
        surface: "menu",
        editor: {} as EditorApi,
        selection: { nodeIds: ["worker"], edgeIds: [], groupIds: [] },
      }),
    ).find((row) => row.id === "sim.kill")!;
  try {
    controller.setNodeStatus("worker", "paused");
    controller.setFault({ kind: "node", node: "worker", down: true });
    expect(kill().label).toBe("Restore");
    kill().run!();
    expect(controller.snapshot().faults ?? []).not.toContainEqual({ kind: "node", node: "worker", down: true });
    expect(controller.snapshot().nodes.worker.status).toBe("paused");
  } finally {
    controller.dispose();
  }
});

it("offers a new version where there is one to deploy, and a rollback while it goes out", async () => {
  const d = faultDrillFixture();
  await loadScaling();
  const controller = new LiveController(d);
  const openInject = vi.fn();
  const registry = new ActionRegistry();
  registry.register(
    liveActions(
      {
        controller,
        slowMotionActive: () => false,
        messageType: () => "Order",
        openInject,
      } as unknown as LiveActionsHost,
      liveSubmenus,
    ),
  );
  const rows = (nodeId: string) =>
    items(
      registry.build({
        target: "node",
        nodeId,
        mode: "live",
        editor: {} as EditorApi,
        selection: { nodeIds: [nodeId], edgeIds: [], groupIds: [] },
      }),
    );
  try {
    const service = d.nodes.find((n) => deployKind(n.stencil))!.id;
    const other = d.nodes.find((n) => !deployKind(n.stencil))!.id;
    expect(rows(other).some((r) => r.id.startsWith("sim.deploy"))).toBe(false);
    rows(service).find((r) => r.id === "sim.deploy")!.run!();
    expect(openInject).toHaveBeenCalledWith(service, undefined, true);
    controller.setFault({ kind: "deploy", node: service, strategy: "canary", rate: 0.5 });
    expect(rows(service).some((r) => r.id === "sim.deploy")).toBe(false);
    rows(service).find((r) => r.id === "sim.deploy-undo")!.run!();
    expect(rows(service).some((r) => r.id === "sim.deploy")).toBe(true);
  } finally {
    controller.dispose();
  }
});
