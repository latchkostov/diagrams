import { t } from "../i18n";
import { canCutLink } from "../model/faultRuntime";
// Context-menu entries for the live view, registered in the "simulation" section of the action
// registry while live mode is on (and offered only in the "live" mode). They change the running engine only; "Save to diagram" is the
// explicit way to keep a tweak. What Inject, Fault and Behaviour list is in ./liveSubmenus.ts, which downloads when a
// menu opens (./submenus.ts).

import type { Action, ActionContext, MenuNode } from "../editor/actions";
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
  flash(text: string): void;
  messageType(nodeId: string): string;
  /** "Record video…". */
  openRecord(): void;
}

/** The rows of the submenus Inject, Fault and Behaviour. */
export type LiveSubmenus = (
  host: LiveActionsHost,
  which: "inject" | "fault" | "behaviour",
  ctx: ActionContext,
) => MenuNode[];

/** Shared registry availability for every surface that can change the live engine. */
export function liveMutationGuard(active: () => boolean) {
  return {
    enabled: () => !active(),
    hint: () => (active() ? t("planning.slowMotion") : undefined),
  };
}

export function liveActions(host: LiveActionsHost, submenu: LiveSubmenus): Action[] {
  const c = host.controller;
  const guard = liveMutationGuard(host.slowMotionActive);
  const isNode = (id: string | undefined): id is string => !!id && !!c.snapshot().nodes[id];
  /** A connection that waits for its moment (LiveController.joinOf) isn't there yet, as its component isn't. */
  const isEdge = (id: string | undefined): id is string => !!id && c.inRun(id);

  const actions: Action[] = [
    {
      id: "sim.inject",
      section: "simulation",
      targets: ["node"],
      label: t("liveView.inject"),
      icon: "bolt",
      order: 10,
      when: (ctx) => isNode(ctx.nodeId),
      children: (ctx) => submenu(host, "inject", ctx),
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
            : isEdge(ctx.edgeId) && canCutLink(c.currentDiagram, ctx.edgeId),
      children: (ctx) => submenu(host, "fault", ctx),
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
      children: (ctx) => submenu(host, "behaviour", ctx),
    },
    {
      id: "sim.trace",
      section: "simulation",
      targets: ["edge"],
      label: (ctx) => (host.tracing() === ctx.edgeId ? t("liveSession.clearHighlight") : t("liveView.highlightPath")),
      icon: "route",
      order: 10,
      when: (ctx) => isEdge(ctx.edgeId),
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
