import { announcePurge } from "./cachePurgeBridge";
import { boundaryRestoreHint } from "../model/faultWords";
import { t } from "../i18n";
import { type Fault } from "../model/faults";
import { deployable } from "../model/deployable";
import { nodeOutage } from "../model/faultRuntime";
import { cacheEnabled, type CacheTable } from "../model/caching";
import type { ActionContext, MenuNode } from "../editor/actions";
import type { EditorApi } from "../editor/types";
import type { NodeStatus } from "../sim/types";
import { resolveProps } from "../sim/defaults";
import { liveMutationGuard, type LiveActionsHost, type LiveSubmenus } from "./liveActions";

// What the live view's Inject, Fault and Behaviour submenus list (./liveActions.ts has the rows that open them). It
// downloads when a menu opens or the palette asks (./submenus.ts).

const CONCURRENCY = [1, 2, 4, 8, 16, 64];

export const liveSubmenus: LiveSubmenus = (host, which, ctx) => submenusOf(host)[which](ctx);

/** Writes a node's live tweaks into the diagram (undoable). */
function saveTweaks({ controller, flash }: LiveActionsHost, editor: EditorApi, nodeId: string): void {
  const tweak = controller.getState().tweaks.get(nodeId);
  if (!tweak) return;
  const patch: Record<string, unknown> = { ...tweak.props };
  if (tweak.status) patch.status = tweak.status === "up" ? undefined : tweak.status;
  editor.setNodeProps(nodeId, patch);
  controller.clearTweaks(nodeId);
  flash(t("liveSession.savedChanges"));
}

function submenusOf(host: LiveActionsHost) {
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

  return {
    inject(ctx: ActionContext): MenuNode[] {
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
    fault(ctx: ActionContext): MenuNode[] {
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
    /** Everything else about a node's live behaviour. */
    behaviour(ctx: ActionContext): MenuNode[] {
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
          run: () => saveTweaks(host, ctx.editor, id),
        });
      }
      return protect(rows);
    },
  };
}
