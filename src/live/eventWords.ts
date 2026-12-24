import { t } from "../i18n";
import { plainPercent } from "../i18n/plain";
import type { SimEvent, SimEventKind } from "../sim/types";
import { lossWords } from "../trace/lossWords";

// The event log's lines, for people. The engine writes each event as one plain English line ("Payments fail
// OrderPlaced #42 (attempt 2)"), the same on every machine; this reads its parts back and says them in the reader's
// language. A line it can't read stays as the engine wrote it.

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
  status: (v) => t("liveView.logStatusOf", v),
};

const FIXED: Record<string, () => string> = {
  up: () => t("liveView.logUp"),
  down: () => t("liveView.logDown"),
  paused: () => t("liveView.logPaused"),
  "timed out": () => t("threads.timedOutMetric"),
  "continuous traffic budget reached; restart to continue": () => t("liveView.logTrafficBudget"),
  "Retries capped at 10 attempts per call": () => t("liveView.logRetryCap"),
  "call depth limit": () => t("liveView.logCallDepth"),
  "open call limit reached": () => t("liveView.logOpenCalls"),
  "cache purge": () => t("liveView.logCachePurge"),
  "cache deploy": () => t("liveView.logCacheDeploy"),
  "probes inconclusive": () => t("liveView.logBreakerProbes"),
};

const withDetail = (line: string, detail: string | undefined) =>
  detail === undefined ? line : t("liveView.logDetail", { line, detail: detailWords(detail) });

function detailWords(detail: string): string {
  if (Object.hasOwn(FIXED, detail)) return FIXED[detail]();
  let m: RegExpExecArray | null;
  if ((m = /^attempt (\d+)$/.exec(detail))) return t("liveView.logAttempt", { count: Number(m[1]) });
  if ((m = /^(\d+) deliveries$/.exec(detail))) return t("liveView.logDeliveries", { count: Number(m[1]) });
  if ((m = /^(\d+) deliveries; built-in dead-letter queue$/.exec(detail)))
    return t("liveView.logDeliveriesKept", { count: Number(m[1]) });
  if ((m = /^deny rule to (.*)$/s.exec(detail))) return t("liveView.logDenyRule", { name: m[1] });
  if ((m = /^failing over to the standby \((\d+) of (\d+) units left\)$/.exec(detail)))
    return t("liveView.logStandby", { left: Number(m[1]), total: Number(m[2]) });
  if ((m = /^(.*): attempt (\d+)\/(\d+) after ([\d.]+) ms, (.*)$/s.exec(detail)))
    return t("liveView.logCallRetry", {
      name: m[1],
      attempt: Number(m[2]),
      max: Number(m[3]),
      wait: m[4],
      reason: detailWords(m[5]),
    });
  if ((m = /^(\d+)% failing over ([\d.]+) s$/.exec(detail)))
    return t("liveView.logBreakerFailing", { percent: plainPercent(Number(m[1])), seconds: m[2] });
  if ((m = /^(.*) → (.*) breaker (opened|testing|closed)(?: \((.*)\))?$/s.exec(detail))) {
    const sides = { from: m[1], to: m[2] };
    const line =
      m[3] === "opened"
        ? t("liveView.logBreakerOpened", sides)
        : m[3] === "testing"
          ? t("liveView.logBreakerTesting", sides)
          : t("liveView.logBreakerClosed", sides);
    return withDetail(line, m[4]);
  }
  return lossWords(detail);
}

function words(e: SimEvent): string {
  if (e.messageId === undefined) {
    const m = /^(.*?) status(?: \((.*)\))?$/s.exec(e.text);
    return m ? withDetail(t("liveView.logStatus", { node: m[1] }), m[2]) : e.text;
  }
  const m = new RegExp(`^(.*?) ${e.kind} (.+? #${e.messageId})(?: \\((.*)\\))?$`, "s").exec(e.text);
  return m ? withDetail(LINES[e.kind]({ node: m[1], message: m[2] }), m[3]) : e.text;
}

// The log rereads its last events on every publish while a run plays; a line's words don't change.
const KEEP = 1000;
let cache = { locale: "", lines: new Map<string, string>() };

export function eventWords(e: SimEvent, locale: string): string {
  if (cache.locale !== locale || cache.lines.size > KEEP) cache = { locale, lines: new Map() };
  const known = cache.lines.get(e.text);
  if (known !== undefined) return known;
  const line = words(e);
  cache.lines.set(e.text, line);
  return line;
}
