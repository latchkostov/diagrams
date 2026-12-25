import { announcePurge } from "./cachePurgeBridge";
import { boundaryRestoreHint } from "../model/faultWords";
import { t } from "../i18n";
import { type Fault } from "../model/faults";
import { deployable } from "../model/deployable";
import { canCutLink, nodeOutage } from "../model/faultRuntime";
import { cacheEnabled, type CacheTable } from "../model/caching";
// Context-menu entries for the live view, registered in the "simulation" section of the action
// registry while live mode is on (and offered only in the "live" mode). They change the running engine only; "Save to diagram" is the
// explicit way to keep a tweak.

import type { Action, MenuNode } from "../editor/actions";
import type { NodeStatus } from "../sim/types";
import { resolveProps } from "../sim/defaults";
import type { LiveController } from "./controller";
import type { XY } from "../editor/types";

export interface LiveActionsHost {
  announce?: (text: string) => void;
  controller: LiveController;
  slowMotionActive(): boolean;
  /** "Custom…" injection: opens the small inject dialog at a screen point. */
  /** The dialog for a message of your own, or (`deploy`) for a new version of the component. */
  openInject(nodeId: string, at: XY | undefined, deploy?: true): void;
  /** "Start a storm here…". */
  startStorm(nodeId: string): void;
  showEvents(nodeId: string | null): void;
  /** "Highlight this path": dims everything that isn't downstream of an edge. */
  trace(edgeId: string | null): void;
  tracing(): string | null;
  /** Message trace: follow the next message at a node (or anywhere), the slowest, or a dead letter. */
  traceNext(nodeId?: string): void;
  traceSlowest(): void;
  traceDeadLettered(): void;
  /** Slow motion: the next message from a node (or anywhere), or the message traced now. */
  slowMotion(nodeId?: string): void;
  slowMotionTrace(): void;
  /** A traced message whose journey can be replayed (the palette's "Slow motion: replay this trace"). */
  canReplayTrace(): boolean;
  endTrace(): void;
  tracingMessage(): boolean;
  /** Writes a node's live tweaks into the diagram (undoable). */
  saveTweaks(nodeId: string): void;
  messageType(nodeId: string): string;
  /** "Record video…". */
  openRecord(): void;
}

const CONCURRENCY = [1, 2, 4, 8, 16, 64];

/** Shared registry availability for every surface that can change the live engine. */
export function liveMutationGuard(active: () => boolean) {
  return {
    enabled: () => !active(),
    hint: () => (active() ? t("planning.slowMotion") : undefined),
  };
}

export function liveActions(host: LiveActionsHost): Action[] {
  const c = host.controller;
  const guard = liveMutationGuard(host.slowMotionActive);
  const protect = (rows: MenuNode[]): MenuNode[] =>
    rows.map((row) =>
      row.type !== "item" || row.id === "sim.events"
        ? row
        : {
            ...row,
            disabled: row.disabled || !guard.enabled(),
            hint: guard.hint() ?? row.hint,
            run: row.run
              ? () => {
                  if (guard.enabled() && !row.disabled) row.run?.();
                }
              : undefined,
            children: row.children && protect(row.children),
          },
    );
  const status = (id: string): NodeStatus => c.snapshot().nodes[id]?.status ?? "up";
  const role = (id: string) => c.snapshot().nodes[id]?.role ?? "none";
  const props = (id: string) => {
    const node = c.currentDiagram.nodes.find((n) => n.id === id);
    return resolveProps(role(id), node?.label ?? id, c.effectiveProps(id), node?.stencil, c.currentDiagram.planning);
  };
  const baseProps = (id: string) => {
    const node = c.currentDiagram.nodes.find((n) => n.id === id);
    const raw = { ...node?.props, ...c.getState().simulation?.setup?.props?.[id] };
    return resolveProps(role(id), node?.label ?? id, raw, node?.stencil, c.currentDiagram.planning);
  };
  const isNode = (id: string | undefined): id is string => !!id && !!c.snapshot().nodes[id];

  const actions: Action[] = [
    {
      id: "sim.inject",
      section: "simulation",
      targets: ["node"],
      label: t("liveView.inject"),
      icon: "bolt",
      order: 10,
      when: (ctx) => isNode(ctx.nodeId),
      children: (ctx) => {
        const id = ctx.nodeId!;
        const type = host.messageType(id);
        const rows: MenuNode[] = [{ type: "header", label: type }];
        for (const n of [1, 10, 100]) {
          rows.push({
            type: "item",
            id: `sim.inject:${n}`,
            label: t("liveView.injectMessages", { count: n }),
            run: () => c.inject(id, n, { type, spreadMs: n > 10 ? 1500 : 0 }),
          });
        }
        rows.push(
          { type: "separator" },
          {
            type: "item",
            id: "sim.inject:custom",
            label: t("liveView.injectCustom"),
            run: () => host.openInject(id, ctx.point),
          },
        );
        return protect(rows);
      },
    },
    {
      id: "sim.trace-next",
      section: "simulation",
      targets: ["node"],
      label: t("liveView.traceFromHere"),
      icon: "trace",
      order: 15,
      when: (ctx) => isNode(ctx.nodeId),
      run: (ctx) => host.traceNext(ctx.nodeId!),
    },
    {
      id: "sim.slowmo-from",
      section: "simulation",
      targets: ["node"],
      label: t("liveView.slowFromHere"),
      icon: "slowmo",
      order: 16,
      when: (ctx) => isNode(ctx.nodeId),
      run: (ctx) => host.slowMotion(ctx.nodeId!),
    },
    {
      id: "sim.storm",
      section: "simulation",
      targets: ["node"],
      label: t("liveView.stormHere"),
      icon: "sparkle",
      order: 20,
      when: (ctx) => isNode(ctx.nodeId),
      run: (ctx) => host.startStorm(ctx.nodeId!),
    },
    {
      id: "sim.fault",
      section: "simulation",
      targets: ["node", "edge", "group"],
      label: t("fault.menu"),
      icon: "bolt",
      order: 35,
      when: (ctx) =>
        ctx.target === "node"
          ? isNode(ctx.nodeId)
          : ctx.target === "group"
            ? !!c.currentDiagram.groups?.some((g) => g.id === ctx.groupId)
            : !!ctx.edgeId && canCutLink(c.currentDiagram, ctx.edgeId),
      children: (ctx) => {
        const faults = c.snapshot().faults ?? [];
        const apply = (fault: Fault) => () => {
          if (!c.setFault(fault) || fault.kind !== "purge") return;
          announcePurge(c, fault, host.announce);
        };
        if (ctx.target === "group") {
          const boundary = ctx.groupId!;
          const down = faults.some((f) => f.kind === "boundary" && f.boundary === boundary);
          return protect([
            {
              type: "item",
              id: "sim.boundary-down",
              label: down ? t("fault.restore") : t("fault.takeDown"),
              run: apply({ kind: "boundary", boundary, down: !down }),
            },
          ]);
        }
        if (ctx.target === "edge") {
          const edge = ctx.edgeId!;
          const cut = faults.some((f) => f.kind === "link" && f.edge === edge);
          return protect([
            {
              type: "item",
              id: "sim.cut-link",
              label: cut ? t("fault.reconnect") : t("fault.cut"),
              run: apply({ kind: "link", edge, cut: !cut }),
            },
          ]);
        }
        const node = ctx.nodeId!;
        const restoreHint = boundaryRestoreHint(c.currentDiagram, node, faults);
        const slow = faults.find((f) => f.kind === "slow" && f.node === node);
        const fail = faults.find((f) => f.kind === "fail" && f.node === node);
        const diagramNode = c.currentDiagram.nodes.find((n) => n.id === node)!;
        const cache = c.effectiveProps(node).cache;
        const caching = cacheEnabled(c.currentDiagram.planning, diagramNode.stencil, role(node), cache);
        const purgeItems = (mode: "hard" | "soft"): MenuNode[] => {
          const table = cache as CacheTable;
          const rows: MenuNode[] = [
            {
              type: "item",
              id: `sim.purge:${mode}:all`,
              label: t("cache.allRules"),
              run: apply({ kind: "purge", node, mode }),
            },
            ...table.rules.map((r) => ({
              type: "item" as const,
              id: `sim.purge:${mode}:rule:${r.id}`,
              label: r.label || r.id,
              run: apply({ kind: "purge", node, mode, rule: r.id }),
            })),
            ...(table.default
              ? [
                  {
                    type: "item" as const,
                    id: `sim.purge:${mode}:default`,
                    label: t("cache.everythingElse"),
                    run: apply({ kind: "purge", node, mode, rule: "" }),
                  },
                ]
              : []),
          ];
          return rows.length <= 12
            ? rows
            : Array.from({ length: Math.ceil(rows.length / 10) }, (_, i) => ({
                type: "item" as const,
                id: `sim.purge:${mode}:group-${i}`,
                label: t("cache.ruleRange", { from: i * 10 + 1, to: Math.min(rows.length, (i + 1) * 10) }),
                children: rows.slice(i * 10, (i + 1) * 10),
              }));
        };
        return protect([
          ...(caching
            ? [
                {
                  type: "item" as const,
                  id: "sim.purge",
                  label: t("cache.purge"),
                  hint: t("cache.purgeHint"),
                  children: purgeItems("hard"),
                },
                {
                  type: "item" as const,
                  id: "sim.soft-purge",
                  label: t("cache.softPurge"),
                  hint: t("cache.softPurgeHint"),
                  children: purgeItems("soft"),
                },
                {
                  type: "item" as const,
                  id: "sim.deploy-purge",
                  label: t("cache.deploy"),
                  hint: t("cache.hardPurge"),
                  run: apply({ kind: "purge", node, reason: "deploy" }),
                },
              ]
            : []),
          // Down only until its new version has started: Roll back is the way out, and Restore would do nothing.
          ...(c.snapshot().nodes[node]?.rollout?.gap
            ? []
            : [
                {
                  type: "item" as const,
                  id: "sim.kill",
                  disabled: !!restoreHint,
                  hint: restoreHint,
                  label: status(node) === "down" ? t("fault.restore") : t("fault.takeDown"),
                  run: () => {
                    const faults = c.snapshot().faults;
                    if (boundaryRestoreHint(c.currentDiagram, node, faults)) return;
                    // A node outage fault (a drill step) holds it down: Restore clears the fault, keeping its own status.
                    if (nodeOutage(faults, node)) c.setFault({ kind: "node", node, down: false });
                    else c.setNodeStatus(node, status(node) === "down" ? "up" : "down");
                  },
                },
              ]),
          ...(["processor", "gateway", "store"].includes(role(node)) || props(node).admission
            ? [
                {
                  type: "item" as const,
                  id: "sim.slow",
                  label: t("fault.slow"),
                  children: ([2, 5, 10] as const).map((factor) => ({
                    type: "item" as const,
                    id: `sim.slow:${factor}`,
                    label: t("fault.factor", { factor }),
                    paletteLabel: t("fault.slowCommand", { factor }),
                    checked: slow?.kind === "slow" && slow.factor === factor,
                    run: apply({ kind: "slow", node, factor }),
                  })),
                },
              ]
            : []),
          ...(role(node) !== "source"
            ? [
                {
                  type: "item" as const,
                  id: "sim.failure",
                  label: t("fault.fail"),
                  children: ([0.1, 0.5] as const).map((rate) => ({
                    type: "item" as const,
                    id: `sim.failure:${rate}`,
                    label: t("fault.rate", { rate: rate * 100 }),
                    paletteLabel: t("fault.failCommand", { rate: rate * 100 }),
                    checked: fail?.kind === "fail" && fail.rate === rate,
                    run: apply({ kind: "fail", node, rate }),
                  })),
                },
              ]
            : []),
          ...(deployable(diagramNode.stencil, role(node))
            ? [
                {
                  type: "item" as const,
                  ...(faults.some((f) => f.kind === "deploy" && f.node === node)
                    ? {
                        id: "sim.deploy-undo",
                        label: t("fault.rollBack"),
                        run: apply({ kind: "deploy", node, strategy: "undo" }),
                      }
                    : {
                        id: "sim.deploy",
                        label: t("fault.deployVersion"),
                        run: () => host.openInject(node, ctx.point, true),
                      }),
                },
              ]
            : []),
          ...(slow || fail
            ? [
                {
                  type: "item" as const,
                  id: "sim.clear-faults",
                  label: t("fault.clear"),
                  run: () => {
                    c.setFault({ kind: "slow", node, factor: 1 });
                    c.setFault({ kind: "fail", node, rate: 0 });
                  },
                },
              ]
            : []),
        ]);
      },
    },
    {
      // Everything else about a node's live behaviour sits one level down (menus stay short).
      id: "sim.behaviour",
      section: "simulation",
      targets: ["node"],
      label: t("liveView.behaviour"),
      icon: "sliders",
      order: 40,
      when: (ctx) => isNode(ctx.nodeId),
      children: (ctx) => {
        const id = ctx.nodeId!;
        const r = role(id);
        const p = props(id);
        const rows: MenuNode[] = [];
        if (status(id) !== "down") {
          rows.push({
            type: "item",
            id: "sim.pause",
            label: status(id) === "paused" ? t("liveView.resume") : t("liveView.pauseNode"),
            run: () => c.setNodeStatus(id, status(id) === "paused" ? "up" : "paused"),
          });
        }
        // A network device's pair or cluster: lose a unit (an active-standby pair fails over), or get them back.
        const device = p.device;
        if (device && device.ha !== "standalone" && status(id) === "up") {
          const base = baseProps(id).replicas;
          if (p.replicas > 1)
            rows.push({
              type: "item",
              id: "sim.fail-unit",
              label: device.ha === "active-standby" ? t("liveView.failActive") : t("liveView.failOne"),
              run: () => c.setNodeProps(id, { replicas: p.replicas - 1 }),
            });
          if (p.replicas < base)
            rows.push({
              type: "item",
              id: "sim.restore-units",
              label: t("liveView.restoreUnits", { count: base }),
              run: () => c.setNodeProps(id, { replicas: base }),
            });
        }
        if (r === "processor") {
          rows.push({
            type: "item",
            id: "sim.concurrency",
            label: t("liveView.concurrency"),
            children: CONCURRENCY.map((n) => ({
              type: "item",
              id: `sim.concurrency:${n}`,
              label: t("liveView.workers", { count: n }),
              checked: p.concurrency === n,
              run: () => c.setNodeProps(id, { concurrency: n }),
            })),
          });
        }
        rows.push(
          { type: "separator" },
          { type: "item", id: "sim.events", label: t("liveView.showNodeEvents"), run: () => host.showEvents(id) },
        );
        if (c.getState().tweaks.has(id)) {
          rows.push({
            type: "item",
            id: "sim.save-tweaks",
            label: t("liveView.saveTweaks"),
            run: () => host.saveTweaks(id),
          });
        }
        return protect(rows);
      },
    },
    {
      id: "sim.trace",
      section: "simulation",
      targets: ["edge"],
      label: (ctx) => (host.tracing() === ctx.edgeId ? t("liveSession.clearHighlight") : t("liveView.highlightPath")),
      icon: "route",
      order: 10,
      when: (ctx) => !!ctx.edgeId,
      run: (ctx) => host.trace(host.tracing() === ctx.edgeId ? null : ctx.edgeId!),
    },
    {
      id: "sim.inject-sources",
      section: "simulation",
      targets: ["canvas"],
      label: t("liveView.injectSources", { count: 10 }),
      icon: "bolt",
      order: 10,
      run: () => c.injectAtSources(10),
    },
    {
      id: "sim.traffic",
      section: "simulation",
      targets: ["canvas"],
      label: t("liveView.continuousTraffic"),
      icon: "traffic",
      order: 20,
      checked: () => c.getState().traffic,
      enabled: () => c.getState().traffic || !c.trafficHint(),
      hint: () => c.trafficHint(),
      run: () => c.setTraffic(!c.getState().traffic),
    },
    {
      // One entry for the three ways in; the palette lists them as "Trace a message › …".
      id: "sim.trace-message",
      section: "simulation",
      targets: ["canvas"],
      label: t("liveView.traceMessage"),
      icon: "trace",
      order: 25,
      children: () => [
        {
          type: "item",
          id: "sim.trace-message:slowmo",
          label: t("liveView.traceSlowmo"),
          keywords: "slow motion watch replay step",
          run: () => host.slowMotion(),
        },
        { type: "item", id: "sim.trace-message:next", label: t("liveView.traceNext"), run: () => host.traceNext() },
        {
          type: "item",
          id: "sim.trace-message:slowest",
          label: t("liveView.traceSlowest"),
          keywords: "latency longest outage",
          run: () => host.traceSlowest(),
        },
        {
          type: "item",
          id: "sim.trace-message:dead-letter",
          label: t("liveView.traceDeadLettered"),
          keywords: "dlq dead letter poison failed outage",
          run: () => host.traceDeadLettered(),
        },
      ],
    },
    {
      id: "sim.slowmo-trace",
      section: "simulation",
      targets: ["canvas"],
      label: t("liveView.replayTrace"),
      icon: "slowmo",
      paletteOnly: true,
      when: () => host.canReplayTrace(),
      run: () => host.slowMotionTrace(),
    },
    {
      id: "sim.trace-end",
      section: "simulation",
      targets: ["canvas"],
      label: t("liveView.endTrace"),
      icon: "trace",
      paletteOnly: true,
      when: () => host.tracingMessage(),
      run: () => host.endTrace(),
    },
    {
      id: "sim.clear-trace",
      section: "simulation",
      targets: ["canvas"],
      label: t("liveSession.clearHighlight"),
      icon: "route",
      order: 30,
      when: () => host.tracing() !== null,
      run: () => host.trace(null),
    },
    {
      id: "sim.record",
      section: "simulation",
      targets: ["canvas"],
      label: t("liveView.recordVideo"),
      icon: "record",
      order: 50,
      run: () => host.openRecord(),
    },
    {
      id: "sim.reset",
      section: "simulation",
      targets: ["canvas"],
      label: t("liveView.restart"),
      icon: "reset",
      order: 40,
      run: () => c.restart(),
    },
  ];
  // Live verbs only exist in live view; the registry offers them there and nowhere else.
  const mutations = new Set(["sim.inject", "sim.storm", "sim.kill", "sim.inject-sources", "sim.traffic", "sim.reset"]);
  return actions.map((action) => ({
    ...action,
    ...(mutations.has(action.id)
      ? {
          enabled: (ctx) => guard.enabled() && (action.enabled?.(ctx) ?? true),
          hint: (ctx) => guard.hint() ?? (typeof action.hint === "function" ? action.hint(ctx) : action.hint),
          run: action.run
            ? (ctx) => {
                if (guard.enabled()) action.run?.(ctx);
              }
            : undefined,
        }
      : {}),
    modes: ["live"],
  }));
}
