import { retryPressure } from "./healthWindow";
import { callFailureRate } from "./callFailureRate";
import { isolate } from "./bidi";
import { memo, useMemo } from "react";
import { useStore, type InternalNode } from "@xyflow/react";
import { routeInputFromStore, useAllRoutes, useRoutingOptions } from "../canvas/edges/useEdgeRoute";
import type { FlowNode } from "../canvas/types";
import { callPillObstacles, placeCallPills, type PillSize } from "./callPillPlacement";
import { t, useLocale } from "../i18n";
export { ThreadMeter } from "./ThreadMeter";

export interface ActiveCall {
  herd?: { item: number; fetches: number; waiting: number; seconds: number };
  breaker?: import("../sim/breaker").BreakerView;
  windowRequests?: number;
  windowAttempts?: number;
  windowRetried?: number;
  attempts?: number;
  retried?: number;
  failed?: number;
  succeeded?: number;
  windowSucceeded?: number;
  windowFallback?: number;
  shortCircuited?: number;
  budgetDenied?: number;
  id: string;
  held: number;
  inFlight: number;
  timedOut?: number;
  /** Recent failures that neither a retry nor a fallback made good. */
  unanswered?: number;
  /** Retries add load, as the health window settled it. */
  pressed?: boolean;
  queued?: number;
  pool?: number;
  from?: string;
  to?: string;
}

/** One shared placement pass: inactive connections never mount routing consumers. */
export const CallPills = memo(
  function CallPills({
    calls,
    readoutScale = 1,
    presenting = false,
  }: {
    calls: ActiveCall[];
    readoutScale?: number;
    presenting?: boolean;
  }) {
    useLocale();
    const options = useRoutingOptions();
    const routes = useAllRoutes(options);
    const nodes = useStore((s) => s.nodeLookup as Map<string, InternalNode<FlowNode>>);
    const [tx, ty, zoom] = useStore((s) => s.transform);
    const viewWidth = useStore((s) => s.width);
    const viewHeight = useStore((s) => s.height);
    const { style, direction, captions, hideDependencies } = options;
    const obstacles = useMemo(() => {
      const input = routeInputFromStore(nodes.values(), [], { style, direction, captions, hideDependencies });
      return callPillObstacles([
        ...input.nodes.flatMap((n) => [
          n.rect,
          ...(n.extra ? [n.extra] : []),
          // Reserve the live busy-thread / in-flight strips, including their counter-scaling.
          {
            x: n.rect.x,
            y: n.rect.y + n.rect.height + 7,
            width: Math.max(320, n.rect.width) * readoutScale,
            height: (presenting ? 26 : 21) * readoutScale,
          },
        ]),
        ...(input.groups ?? []).map((g) => g.header),
        ...[...routes.values()].flatMap((r) =>
          r.label
            ? [
                {
                  x: r.label.x - r.label.width / 2,
                  y: r.label.y - r.label.height / 2,
                  width: r.label.width,
                  height: r.label.height,
                },
              ]
            : [],
        ),
      ]);
    }, [nodes, routes, style, direction, captions, hideDependencies, readoutScale, presenting]);
    const labels = calls.map(
      ({
        id,
        held,
        inFlight,
        timedOut,
        unanswered,
        pressed,
        queued = 0,
        pool,
        from = "",
        to = "",
        breaker,
        herd,
        ...retry
      }) => {
        const amplification = (retry.windowRequests ?? 0) > 0 ? (retry.windowAttempts ?? 0) / retry.windowRequests! : 1;
        const failures = callFailureRate(retry);
        const percent = failures.available ? isolate(`${Math.round(100 * failures.rate)}%`) : "—";
        const showRetry = pressed ?? retryPressure(retry);
        const label = {
          id,
          // Calls that fail look it, whatever made them fail; the pill has words for it when nothing else is going on.
          timedOut: timedOut || unanswered,
          title:
            unanswered && !timedOut
              ? t("hover.failedVerdict", { count: unanswered })
              : held
                ? t("threads.pillHeldTitle", { count: held, from, to })
                : t("threads.pillFreeTitle", { count: inFlight, queued, from, to }),
          text:
            pool && (held || inFlight || queued) && held
              ? t("threads.pillPoolHeld", { count: inFlight, queued, timedOut: timedOut ?? 0 })
              : pool && (inFlight || queued)
                ? t("threads.pillPoolFree", { count: inFlight, pool, queued, timedOut: timedOut ?? 0 })
                : timedOut
                  ? t("threads.pillTimeout", { count: timedOut })
                  : held
                    ? t("threads.pillHeld", { count: held })
                    : unanswered && !inFlight
                      ? t("threads.pillFailed", { count: unanswered })
                      : t("threads.pillFlight", { count: inFlight }),
        };
        const answered = retry.windowFallback ?? 0;
        const share = answered / Math.max(1e-9, answered + (retry.windowSucceeded ?? 0));
        // Rounded up to 1% and, while any call still succeeds, down to 99%.
        const fallback =
          answered > 0 && isolate(`${share < 1 ? Math.min(99, Math.max(1, Math.round(100 * share))) : 100}%`);
        const withFallback = <T extends { text: string; title: string }>(pill: T, text = pill.text): T =>
          fallback
            ? {
                ...pill,
                text:
                  text !== pill.text
                    ? text
                    : // Nothing is on its way any more: the share is all there is to say.
                      text === label.text && !label.timedOut && !held && !inFlight && !queued
                      ? t("fallback.pillOnly", { percent: fallback })
                      : t("fallback.pill", { calls: text, percent: fallback }),
                title: t("fallback.pillLately", { title: pill.title, from, count: answered }),
              }
            : pill;
        if (herd)
          return {
            ...label,
            timedOut: 0,
            herd: true,
            herdWarning: herd.fetches > 1,
            text: t("cache.pill", {
              mode: herd.fetches > 1 ? "fetching" : "held",
              count: herd.fetches > 1 ? herd.fetches : herd.waiting,
            }),
            title: t("cache.pillTitle", {
              mode: herd.fetches > 1 ? "fetching" : "held",
              count: herd.fetches > 1 ? herd.fetches : herd.waiting,
              item: herd.item,
              seconds: herd.seconds.toFixed(1),
              origin: to,
            }),
          };
        if (breaker && breaker.state !== "closed")
          return withFallback(
            {
              ...label,
              // Open is no alarm while a fallback answers everything it refuses.
              timedOut: breaker.state === "open" && !(fallback && unanswered === 0) ? 1 : 0,
              text:
                breaker.state === "open"
                  ? t("resilience.breakerOpen", { seconds: Math.ceil(breaker.remainingMs / 1000) })
                  : t("resilience.breakerTesting", { sent: breaker.probesSettled, probes: breaker.probes }),
              title: failures.available
                ? t("resilience.breakerTitle", { from, to, percent, count: failures.total })
                : t("resilience.breakerTitleUnavailable", { from, to }),
            },
            fallback && breaker.state === "open"
              ? t("fallback.pillOpen", { percent: fallback, seconds: Math.ceil(breaker.remainingMs / 1000) })
              : undefined,
          );
        return withFallback(
          showRetry
            ? {
                ...label,
                text: t("resilience.pill", {
                  calls: label.text,
                  ratio: amplification.toFixed(1),
                  budget: retry.budgetDenied ? t("resilience.budgetUsed") : "",
                }),
                title: t("resilience.pillTitle", {
                  from,
                  attempts: ((retry.windowAttempts ?? 0) / 10).toFixed(1),
                  requests: ((retry.windowRequests ?? 0) / 10).toFixed(1),
                  retried: retry.retried ?? 0,
                  percent,
                }),
              }
            : label,
        );
      },
    );
    // Count changes of the same text dimensions reuse the entire placement pass.
    const dimensions = JSON.stringify(
      labels.map(({ id, text }) => ({ id, width: (text.length * 7 + 16) * readoutScale, height: 20 * readoutScale })),
    );
    const placements = useMemo(
      () =>
        placeCallPills(JSON.parse(dimensions) as PillSize[], routes, obstacles, {
          x: -tx / zoom,
          y: -ty / zoom,
          width: viewWidth / zoom,
          height: viewHeight / zoom,
        }),
      [dimensions, routes, obstacles, tx, ty, zoom, viewWidth, viewHeight],
    );
    return labels.map((label) => {
      const { id, text, title, timedOut } = label;
      const herd = "herd" in label && label.herd;
      const warning = "herdWarning" in label && label.herdWarning;
      const box = placements.get(id);
      if (!box) return null;
      return (
        <span
          key={id}
          className={`lv-call-pill${warning ? " is-herd" : timedOut ? " is-timeout" : ""}`}
          style={{ left: box.x, top: box.y, transform: `scale(${readoutScale})`, transformOrigin: "top left" }}
          data-call-edge={id}
          data-detail-measure={text.length}
          aria-label={`${text} · ${title}`}
          data-testid={`call-pill-${id}`}
        >
          <span className={`lv-pill-glyph${timedOut ? " is-loss" : ""}`} aria-hidden>
            {herd ? "⚡" : timedOut ? "✕" : "↗"}
          </span>{" "}
          <bdi>
            {text
              .replace(/^[↗✕⚡]\s*/, "")
              .split(/(↻)/)
              .map((part, index) =>
                part === "↻" ? (
                  <span key={index} className="lv-pill-glyph is-retry" aria-hidden>
                    ↻
                  </span>
                ) : (
                  part
                ),
              )}
          </bdi>
        </span>
      );
    });
  },
  (a, b) =>
    a.readoutScale === b.readoutScale &&
    a.presenting === b.presenting &&
    a.calls.length === b.calls.length &&
    a.calls.every(
      (c, i) =>
        JSON.stringify(c.breaker) === JSON.stringify(b.calls[i].breaker) &&
        JSON.stringify(c.herd) === JSON.stringify(b.calls[i].herd) &&
        c.windowRequests === b.calls[i].windowRequests &&
        c.windowAttempts === b.calls[i].windowAttempts &&
        c.windowRetried === b.calls[i].windowRetried &&
        c.budgetDenied === b.calls[i].budgetDenied &&
        c.retried === b.calls[i].retried &&
        c.failed === b.calls[i].failed &&
        c.succeeded === b.calls[i].succeeded &&
        c.windowFallback === b.calls[i].windowFallback &&
        (!c.windowFallback || c.windowSucceeded === b.calls[i].windowSucceeded) &&
        c.shortCircuited === b.calls[i].shortCircuited &&
        c.attempts === b.calls[i].attempts &&
        c.id === b.calls[i].id &&
        c.held === b.calls[i].held &&
        c.inFlight === b.calls[i].inFlight &&
        c.timedOut === b.calls[i].timedOut &&
        c.unanswered === b.calls[i].unanswered &&
        c.pressed === b.calls[i].pressed &&
        c.queued === b.calls[i].queued &&
        c.pool === b.calls[i].pool &&
        c.from === b.calls[i].from &&
        c.to === b.calls[i].to,
    ),
);
