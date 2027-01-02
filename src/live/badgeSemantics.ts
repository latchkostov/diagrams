import type { DiagramFile } from "../model/types";
import { profileOf } from "../stencils/profiles";
import { getLocale, state as i18n, t } from "../i18n";
import type { LiveState } from "./controller";
import { currentHealth } from "./healthWindow";
import { formatCount, formatRate } from "./format";
import { latencyLabel } from "./latencyFormat";
import { cacheReadout } from "./cacheReadout";
import { doneAgain } from "./doneAgain";
import { BROKERS } from "./badgeMemo";

const families = new WeakMap<DiagramFile, Map<string, string>>();
const hidden = new WeakMap<HTMLElement, Map<Element, string | null>>();
// Deduplicate notifications without keeping entire Live snapshots alive through the DOM.
const publications = new WeakMap<LiveState, object>();
const written = new WeakMap<
  HTMLElement,
  {
    publication: object;
    idle: boolean;
    readout: HTMLElement;
    meter: Element;
    locale: string;
    catalog: typeof i18n.c;
    kind?: string;
    fault?: string | null;
    capacity?: string | null;
  }
>();

/** Virtual-cursor reading does not focus or pan. Refresh semantics even while visual ink waits.
 * This runs once per publication, without React renders or geometry/style reads. */
export function refresh(
  badges: Iterable<HTMLElement>,
  state: LiveState,
  visible: ReadonlySet<string> | null,
  diagram: DiagramFile,
  dirty?: ReadonlySet<HTMLElement>,
) {
  let kinds = families.get(diagram);
  if (!kinds) {
    kinds = new Map(
      diagram.nodes.map((n) => [n.id, profileOf(n.stencil)?.family === "serverless" ? "execution" : "thread"]),
    );
    families.set(diagram, kinds);
  }
  let publication = publications.get(state);
  if (!publication) publications.set(state, (publication = {}));
  const locale = getLocale();
  const catalog = i18n.c;
  for (const badge of badges) {
    const id = badge.dataset.testid!.slice("node-badge-".length);
    const s = state.snapshot.nodes[id];
    const previous = written.get(badge);
    let readout = previous?.readout.parentElement === badge ? previous.readout : null;
    if (!s || !visible || visible.has(id) || BROKERS.has(s.role) || badge.classList.contains("is-hovered")) {
      for (const [element, original] of hidden.get(badge) ?? []) {
        if (original === null) element.removeAttribute("aria-hidden");
        else element.setAttribute("aria-hidden", original);
      }
      hidden.delete(badge);
      written.delete(badge);
      readout?.remove();
      continue;
    }
    const inspect = !readout || !dirty || dirty.has(badge);
    if (!readout) {
      readout = document.createElement("span");
      readout.className = "sr-only";
      readout.setAttribute("role", "group");
      readout.dataset.badgeSemanticsText = "";
      badge.append(readout);
    }
    let meter = readout.firstElementChild;
    if (!meter) {
      const span = document.createElement("span");
      span.dataset.testid = `thread-readout-${id}`;
      readout.append(span);
      meter = span;
    }
    let fault = previous?.fault;
    let capacity = previous?.capacity;
    if (inspect) {
      let originals = hidden.get(badge);
      if (!originals) hidden.set(badge, (originals = new Map()));
      for (const child of originals.keys()) if (child.parentElement !== badge) originals.delete(child);
      for (const child of badge.children) {
        if (child === readout || originals.has(child)) continue;
        originals.set(child, child.getAttribute("aria-hidden"));
        if (child.getAttribute("aria-hidden") !== "true") child.setAttribute("aria-hidden", "true");
      }
      fault = badge.querySelector('[data-testid^="node-fault-"]')?.textContent;
      capacity = badge.querySelector('[data-testid^="capacity-label-"]')?.getAttribute("aria-label");
    }
    const threads = s.threads;
    const kind = threads && kinds.get(id);
    const same =
      previous?.readout === readout &&
      previous.meter === meter &&
      previous.locale === locale &&
      previous.catalog === catalog &&
      previous.kind === kind &&
      previous.fault === fault &&
      previous.capacity === capacity;
    if (same && previous.publication === publication) continue;

    const health = currentHealth(s);
    const labels = [
      health.dropped ? t("threads.lostCount", { count: health.dropped }) : "",
      s.blocked ? `${t("hover.blocked")}: ${formatCount(s.blocked)}` : "",
      health.rejected > health.shed ? t("hover.rejectedVerdict", { count: health.rejected - health.shed }) : "",
      s.shed ? t("resilience.shedDetail", { count: s.shed }) : "",
      s.queueLimit !== undefined ? t("resilience.queueOf", { count: s.queueDepth ?? 0, limit: s.queueLimit }) : "",
      s.queryLimit
        ? t("hover.queriesNow", {
            working: formatCount(s.inFlight),
            limit: formatCount(s.queryLimit),
            waiting: formatCount(s.backlog),
          })
        : "",
      doneAgain(s),
      s.latency ? latencyLabel(s.latency) : "",
      cacheReadout(s)?.label ?? "",
      s.failingOver ? t("hover.failoverVerdict") : "",
      s.fleet ? t("hover.readyDesired", s.fleet) : "",
      s.fleet?.starting ? t("autoscaling.startingBadge", s.fleet) : "",
      s.fleet?.draining ? t("autoscaling.drainingBadge", s.fleet) : "",
      s.fleet?.decision?.reason === "max" ? t("autoscaling.maxReached") : "",
      s.idleReplicas
        ? t("broker.assigned", { active: (s.replicas ?? 0) - s.idleReplicas, configured: s.replicas ?? 0 })
        : "",
      fault,
      capacity,
    ].filter(Boolean);
    // With no optional labels or meter, consecutive idle publications have identical output.
    const idle = s.status === "up" && s.processed === 0 && s.throughput === 0 && !threads && !labels.length;
    if (idle && same && previous.idle) {
      previous.publication = publication;
      continue;
    }
    written.set(badge, { publication, idle, readout, meter, locale, catalog, kind, fault, capacity });
    labels.unshift(
      `${t("hover.processed")}: ${formatCount(s.processed)}`,
      `${t("hover.throughput")}: ${formatRate(s.throughput)}`,
    );
    const verdict =
      s.status === "down" ? t("hover.downVerdict") : s.status === "paused" ? t("hover.pausedVerdict") : "";
    if (verdict) labels.unshift(verdict);
    const text = labels.join(". ");
    if (readout.getAttribute("aria-label") !== text) readout.setAttribute("aria-label", text);
    const noun = threads ? t("threads.noun", { kind: kind ?? "thread" }) : "";
    const busy = threads ? threads.working + threads.waiting : 0;
    const known = threads && Number.isFinite(threads.slots);
    const attributes = {
      role: known ? "meter" : undefined,
      "aria-label": known ? t("threads.busy", { busy, slots: threads.slots, noun }) : undefined,
      "aria-valuemin": known ? 0 : undefined,
      "aria-valuemax": known ? Math.max(1, threads.slots) : undefined,
      "aria-valuenow": known ? Math.min(busy, threads.slots) : undefined,
      "aria-valuetext": known && threads.inFlight ? t("threads.inFlight", { count: threads.inFlight }) : undefined,
    };
    for (const [key, value] of Object.entries(attributes)) {
      if (value === undefined) {
        if (meter.hasAttribute(key)) meter.removeAttribute(key);
      } else if (meter.getAttribute(key) !== String(value)) meter.setAttribute(key, String(value));
    }
    const unknown = threads && !known ? t("threads.unknownPool", { busy, noun }) : "";
    if (meter.textContent !== unknown) meter.textContent = unknown;
  }
}
