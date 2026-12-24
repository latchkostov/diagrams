import { t } from "../i18n";
import { plainPercent } from "../i18n/plain";
import type { SimEvent, SimEventKind } from "../sim/types";
import { reasonWords } from "../trace/lossWords";

// The event log's lines, for people. The engine writes each event as one plain English line ("Payments fail
// OrderPlaced #42 (attempt 2)"), the same on every machine; this reads its parts back and says them as people read a log
// ("Payments: failed OrderPlaced #42 (attempt 2)"), in their language. A line it can't read stays as the engine wrote it.

const LINES: Record<SimEventKind, (values: { node: string; message: string }) => string> = {
  inject: (v) => t("liveView.logInject", v),
  deliver: (v) => t("liveView.logDeliver", v),
  process: (v) => t("liveView.logProcess", v),
  fail: (v) => t("liveView.logFail", v),
  retry: (v) => t("liveView.logRetry", v),
  deadletter: (v) => t("liveView.logDeadLetter", v),
  drop: (v) => t("liveView.logDrop", v),
  reject: (v) => t("liveView.logReject", v),
  block: (v) => t("liveView.logBlock", v),
  fallback: (v) => t("liveView.logFallback", v),
  status: (v) => t("liveView.logStatusOf", v),
};

/** What a node's own line says in brackets, when that is all it says. */
const STATUS: Record<string, () => string> = {
  up: () => t("liveView.logUp"),
  down: () => t("liveView.logDown"),
  paused: () => t("liveView.logPaused"),
  "continuous traffic budget reached; restart to continue": () => t("liveView.logTrafficBudget"),
  "Retries capped at 10 attempts per call": () => t("liveView.logRetryCap"),
  "call depth limit": () => t("liveView.logCallDepth"),
  "open call limit reached": () => t("liveView.logOpenCalls"),
  "cache purge": () => t("liveView.logCachePurge"),
  "cache deploy": () => t("liveView.logCacheDeploy"),
};

/** Why a call's caller answered from its fallback (src/sim/engine/fallbacks.ts). */
const CAUSES: Record<string, string> = {
  "it is down": "down",
  "a call it makes timed out": "upstream",
  "it shed the request": "shed",
  throttled: "quota",
  "timed out": "timeout",
  "breaker open": "breaker",
  failed: "failed",
};

const detailed = (line: string, detail: string) => t("liveView.logDetail", { line, detail });

/**
 * What the engine wrote in brackets, or undefined when it isn't one of its own phrases. A name can hold any of those
 * phrases, so only the ones this kind of line ends with count, and each pattern takes the last. `label` is the name of
 * the node the line is about.
 */
function detailWords(kind: SimEventKind, detail: string, label: string): string | undefined {
  let m: RegExpExecArray | null;
  if (kind === "block") {
    const rule = "deny rule to ";
    return detail.startsWith(rule) ? t("liveView.logDenyRule", { name: detail.slice(rule.length) }) : undefined;
  }
  if (kind === "fallback") {
    m = /^(.*): (.*)$/s.exec(detail);
    return m && Object.hasOwn(CAUSES, m[2])
      ? t("liveView.logFallbackCause", { name: m[1], cause: CAUSES[m[2]] })
      : undefined;
  }
  if (kind === "retry" && (m = /^(.*): attempt (\d+)\/(\d+) after ([\d.]+) ms, (timed out|\w+)$/s.exec(detail)))
    return t("liveView.logCallRetry", {
      name: m[1],
      attempt: Number(m[2]),
      max: Number(m[3]),
      wait: m[4],
      reason: m[5] === "timed out" ? t("threads.timedOutMetric") : m[5],
    });
  if (kind === "status") {
    // The breaker is on a call from this node, so what follows the arrow after its name is the other one's.
    const from = `${label} → `;
    if (
      detail.startsWith(from) &&
      (m =
        /^(.*) breaker (opened|testing|closed)(?: \((?:(\d+)% failing over ([\d.]+) s|probes inconclusive)\))?$/s.exec(
          detail.slice(from.length),
        ))
    ) {
      const sides = { from: label, to: m[1] };
      if (m[2] === "testing") return t("liveView.logBreakerTesting", sides);
      if (m[2] === "closed") return t("liveView.logBreakerClosed", sides);
      const line = t("liveView.logBreakerOpened", sides);
      if (!detail.endsWith(")")) return line;
      return detailed(
        line,
        m[3]
          ? t("liveView.logBreakerFailing", { percent: plainPercent(Number(m[3])), seconds: m[4] })
          : t("liveView.logBreakerProbes"),
      );
    }
    if ((m = /^failing over to the standby \((\d+) of (\d+) units left\)$/.exec(detail)))
      return t("liveView.logStandby", { left: Number(m[1]), total: Number(m[2]) });
    return Object.hasOwn(STATUS, detail) ? STATUS[detail]() : undefined;
  }
  if ((m = /^attempt (\d+)$/.exec(detail))) return t("liveView.logAttempt", { count: Number(m[1]) });
  if ((m = /^(\d+) deliveries$/.exec(detail))) return t("liveView.logDeliveries", { count: Number(m[1]) });
  if ((m = /^(\d+) deliveries; built-in dead-letter queue$/.exec(detail)))
    return t("liveView.logDeliveriesKept", { count: Number(m[1]) });
  return reasonWords(detail);
}

/** `label`: the node's name in the diagram. A line that doesn't start with it (renamed since) stays as it is. */
function words(e: SimEvent, label: string): string {
  const start = `${label} ${e.kind} `;
  if (!e.text.startsWith(start)) return e.text;
  const node = label || e.nodeId;
  const rest = e.text.slice(start.length);
  if (e.messageId === undefined) {
    if (e.kind !== "status" || !/^\(.*\)$/s.test(rest)) return e.text;
    const detail = rest.slice(1, -1);
    return t("liveView.logState", { node, detail: detailWords("status", detail, label) ?? detail });
  }
  // "OrderPlaced #42", then perhaps its detail in brackets. A type or another node's name may hold " #42" too: the last
  // one followed by a detail the engine writes is it, else the last one of all.
  const id = ` #${e.messageId}`;
  let found: { message: string; detail: string; said?: string } | undefined;
  for (let at = rest.lastIndexOf(id); at > 0; at = rest.lastIndexOf(id, at - 1)) {
    const message = rest.slice(0, at + id.length);
    const after = rest.slice(message.length);
    if (!after) return LINES[e.kind]({ node, message });
    if (!/^ \(.*\)$/s.test(after)) continue;
    const detail = after.slice(2, -1);
    const said = detailWords(e.kind, detail, label);
    found = said === undefined && found ? found : { message, detail, said };
    if (said !== undefined) break;
  }
  if (!found) return e.text;
  return detailed(LINES[e.kind]({ node, message: found.message }), found.said ?? found.detail);
}

// The log rereads its last events on every publish while a run plays; a line's words don't change.
const KEEP = 1000;
let cache = { locale: "", lines: new Map<string, string>() };

export function eventWords(e: SimEvent, locale: string, label = ""): string {
  if (cache.locale !== locale || cache.lines.size > KEEP) cache = { locale, lines: new Map() };
  // Two events can share one text: a node named "Orders retry" that fails, and one named "Orders" that retries.
  const key = `${e.kind}\n${e.messageId ?? ""}\n${label}\n${e.text}`;
  const known = cache.lines.get(key);
  if (known !== undefined) return known;
  const line = words(e, label);
  cache.lines.set(key, line);
  return line;
}
