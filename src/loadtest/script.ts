import { t } from "../i18n";
import { formatDuration, formatNumber } from "../i18n/format";
import { slugify } from "../interop/files";
import type { DiagramFile } from "../model/types";
import { cleanText } from "../report/clean";
import { COUNTERS, METRIC_OF, RESULTS_FORMAT } from "./format";
import { countOf, executorOf } from "./load";
import { LEFT_OUT, MAX_VUS, TIMEOUT_MS, type Field, type LoadPlan } from "./plan";
import { noteWords, unseenWords } from "./words";

// The k6 script of a plan. Its code and names are plain ASCII; its comments are in the app's language. Everything from
// the diagram is either a JSON string or a cleaned comment, so no name can end one and become code.

/** A JavaScript string. Anything but printable ASCII is escaped: no invisible or reordering character survives. */
export const quote = (text: string): string =>
  JSON.stringify(text).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** One line of a comment, also without the marks nobody sees: in code, an invisible character is only ever a trick. */
const plain = (text: string) =>
  cleanText(text)
    .replace(/[\u00ad\u061c\u180e\u200b-\u200f\u2060-\u206f]/g, "")
    .replace(/[\s\u2028\u2029]+/g, " ")
    .trim();
const WIDTH = 110;
function comment(text: string, first = "// ", rest = "// "): string[] {
  const lines: string[] = [];
  let line = first;
  for (const word of plain(text).split(" ")) {
    if (line.length + word.length > WIDTH && line.trim() !== first.trim()) {
      lines.push(line.trimEnd());
      line = rest;
    }
    line += `${word} `;
  }
  lines.push(line.trimEnd());
  return lines;
}
const bullets = (texts: string[]) => texts.flatMap((text) => comment(text, "// - ", "//   "));

const number = (n: number) => {
  const s = String(n);
  // k6's thresholds and people both read "0.0000001" better than "1e-7".
  return s.includes("e") ? n.toFixed(Math.min(20, n < 1 ? 12 : 0)) : s;
};

/** `{ a: 1, b: "x" }` on one line. */
const object = (entries: [key: string, code: string][]) =>
  entries.length
    ? `{ ${entries.map(([k, v]) => `${/^[A-Za-z_]\w*$/.test(k) ? k : quote(k)}: ${v}`).join(", ")} }`
    : "{}";
/** `[["page", "2"]]`: a list, so that no name means anything to JavaScript. */
const pairs = (fields: readonly Field[]) =>
  `[${fields.map((f) => `[${quote(f.name)}, ${"env" in f ? `needed(${quote(f.env)})` : quote(f.value)}]`).join(", ")}]`;

/** A name that is only ever a file in this folder: not a path, and nothing a command line reads as an option. */
const fileBase = (plan: LoadPlan, base?: string) =>
  (base || slugify(plan.diagram))
    .replace(/[^\w.-]+/g, "-")
    .replace(/^[-.]+/, "")
    .slice(0, 80) || "diagram";
export const scriptName = (plan: LoadPlan, base?: string) => `${fileBase(plan, base)}-load-test.js`;
export const resultsName = (plan: LoadPlan, base?: string) => `${fileBase(plan, base)}-load-test-results.json`;

/** How it is run, with every variable it can't do without. */
export function runCommand(plan: LoadPlan, base?: string): string {
  const needed = [
    ...plan.targets.map((target) => [target.url, "https://staging.example.com"]),
    ...secrets(plan).map((name) => [name, "..."]),
  ];
  return `k6 run ${needed.map(([name, value]) => `-e ${name}=${value} `).join("")}${scriptName(plan, base)}`;
}

const secrets = (plan: LoadPlan) => [
  ...new Set(plan.requests.flatMap((r) => [...r.headers, ...r.query].flatMap((f) => ("env" in f ? [f.env] : [])))),
];

export function writeScript(plan: LoadPlan, diagram: DiagramFile, base?: string): string {
  const several = plan.targets.length > 1;
  const results = resultsName(plan, base);
  const left = plan.notes.filter((n) => LEFT_OUT.has(n.kind));
  const fill = plan.notes.filter((n) => !LEFT_OUT.has(n.kind));
  const label = (tag: string) => [...plan.sources, ...plan.targets].find((x) => x.tag === tag)?.label ?? tag;
  const unseen = plan.checks.flatMap((c) => ("why" in c ? [c] : []));

  const thresholds: string[] = [];
  const rules = new Map<string, string[]>();
  const rule = (metric: string, limit: string) => rules.set(metric, [...(rules.get(metric) ?? []), limit]);
  const why = new Map<string, string[]>();
  for (const check of plan.checks) {
    if ("why" in check) continue;
    const tag = check.tag.startsWith("s") ? "source" : "target";
    const { op, value } = check.expectation;
    const times = check.seen === "p95" || check.seen === "p50";
    const metric = `${times ? "http_req_duration" : METRIC_OF[check.seen as keyof typeof METRIC_OF]}{${tag}:${check.tag}}`;
    const of = check.seen === "p95" ? "p(95)" : check.seen === "p50" ? "med" : "count";
    rule(metric, `${of}${op}${number(check.seen === "rate" ? value * check.seconds! : value)}`);
    why.set(metric, [
      ...(why.get(metric) ?? []),
      check.seen === "rate"
        ? t("loadTest.script.rate", {
            expectation: check.expectation.label,
            rate: formatNumber(value),
            time: formatDuration(check.seconds! * 1000),
          })
        : check.expectation.label,
    ]);
  }
  for (const [metric, limits] of rules) {
    for (const words of why.get(metric)!) thresholds.push(...comment(words).map((l) => `    ${l}`));
    thresholds.push(`    ${quote(metric)}: [${limits.map(quote).join(", ")}],`);
  }
  // k6 reports a part of a metric only if a threshold names it. These always pass.
  const parts = [
    ...plan.sources.map((s) => `source:${s.tag}`),
    ...plan.targets.map((x) => `target:${x.tag}`),
    ...plan.requests.map((r) => `request:${r.tag}`),
  ];

  const out = [
    ...comment(t("loadTest.script.about", { diagram: plan.diagram, simulation: plan.simulation.title })),
    ...comment(t("loadTest.permission")),
    "//",
    ...comment(t("loadTest.script.run")),
    `//   ${runCommand(plan, base)}`,
    ...(several
      ? plan.targets.flatMap((x) =>
          comment(t("loadTest.script.address", { name: x.url, target: x.label }), "//   ", "//   "),
        )
      : []),
    ...plan.targets.flatMap((x) => comment(t("loadTest.script.token", { name: x.token, target: x.label }))),
    ...comment(t("loadTest.script.after", { file: results })),
    ...(fill.length
      ? ["//", ...comment(t("loadTest.script.check")), ...bullets(fill.map((n) => noteWords(n, diagram)))]
      : []),
    ...(left.length
      ? ["//", ...comment(t("loadTest.script.leftOut")), ...bullets(left.map((n) => noteWords(n, diagram)))]
      : []),
    ...(unseen.length
      ? [
          "//",
          ...comment(t("loadTest.script.unseen")),
          ...bullets(unseen.map((c) => t("loadTest.pair", { name: c.expectation.label, value: unseenWords(c.why) }))),
        ]
      : []),
    "",
    'import http from "k6/http";',
    'import exec from "k6/execution";',
    'import { Counter } from "k6/metrics";',
    "",
    "function needed(name) {",
    "  const value = __ENV[name];",
    // Thrown while the script loads: nothing has been sent.
    '  if (!value) throw new Error("Set " + name + ": k6 run -e " + name + "=...");',
    "  return value;",
    "}",
    "function address(name) {",
    "  const url = needed(name);",
    '  if (!/^https?:\\/\\/[^/]/i.test(url)) throw new Error(name + " must start with http:// or https://");',
    '  return url.replace(/\\/+$/, "");',
    "}",
    "",
    ...comment(t("loadTest.script.targets")),
    "const TARGETS = {",
    ...plan.targets.flatMap((x) => [
      ...comment(x.label).map((l) => `  ${l}`),
      `  ${x.tag}: { url: address(${quote(x.url)}), token: __ENV[${quote(x.token)}] },`,
    ]),
    "};",
    "",
    ...comment(t("loadTest.script.requests")),
    "const REQUESTS = {",
    ...plan.requests.flatMap((r) => [
      `  ${r.tag}: {`,
      `    target: ${quote(r.target)},`,
      `    method: ${quote(r.method)},`,
      `    path: ${quote(r.path)},`,
      ...(r.query.length ? [`    query: ${pairs(r.query)},`] : []),
      ...(r.headers.length ? [`    headers: ${pairs(r.headers)},`] : []),
      ...(r.body ? [...comment(t("loadTest.script.body")).map((l) => `    ${l}`), "    body: {},"] : []),
      ...(r.timeoutMs ? [`    timeout: ${quote(`${r.timeoutMs}ms`)},`] : []),
      "  },",
    ]),
    "};",
    "",
    ...comment(t("loadTest.script.shares")),
    "const SENDS = {",
    ...plan.scenarios.map(
      (s) =>
        `  ${quote(s.name)}: [${s.requests.map((r) => `[${quote(r.tag)}, ${Number(r.share.toFixed(6))}]`).join(", ")}],`,
    ),
    "};",
    "",
    "export const options = {",
    "  discardResponseBodies: true,",
    ...comment(t("loadTest.script.redirects")).map((l) => `  ${l}`),
    "  maxRedirects: 0,",
    '  summaryTrendStats: ["med", "p(95)", "p(99)", "max", "count"],',
    ...comment(t("loadTest.script.scenarios")).map((l) => `  ${l}`),
    "  scenarios: {",
    ...plan.scenarios.flatMap((s) => {
      const { executor, startTime, ...rest } = executorOf(s.load);
      const count = countOf(s.load);
      const ends = { from: label(s.source), to: label(s.target), count };
      return [
        ...comment(
          s.label
            ? t("loadTest.script.scenarioNamed", { ...ends, name: s.label })
            : t("loadTest.script.scenario", ends),
        ).map((l) => `    ${l}`),
        `    ${quote(s.name)}: {`,
        `      executor: ${quote(executor)},`,
        ...(startTime ? [`      startTime: ${quote(startTime)},`] : []),
        ...Object.entries(rest).flatMap(([key, value]) =>
          Array.isArray(value)
            ? [
                `      ${key}: [`,
                ...value.map((stage) => `        { target: ${stage.target}, duration: ${quote(stage.duration)} },`),
                "      ],",
              ]
            : [`      ${key}: ${typeof value === "string" ? quote(value) : value},`],
        ),
        ...(s.vus === MAX_VUS ? comment(t("loadTest.script.users")).map((l) => `      ${l}`) : []),
        `      preAllocatedVUs: ${s.vus},`,
        `      maxVUs: ${s.maxVus},`,
        `      tags: { source: ${quote(s.source)}, target: ${quote(s.target)} },`,
        "    },",
      ];
    }),
    "  },",
    "  thresholds: {",
    ...(thresholds.length ? [...comment(t("loadTest.script.expectations")).map((l) => `    ${l}`), ...thresholds] : []),
    "  },",
    "};",
    "",
    ...comment(t("loadTest.script.counters")),
    "const counters = {",
    ...COUNTERS.map((c) => `  ${c}: new Counter(${quote(c)}),`),
    "};",
    "",
    ...comment(t("loadTest.script.parts")),
    `for (const part of [${parts.map(quote).join(", ")}]) {`,
    '  report("http_req_duration{" + part + "}", "max>=0");',
    '  for (const name in counters) report(name + "{" + part + "}", "count>=0");',
    "}",
    "for (const name in options.scenarios) {",
    '  report("dropped_iterations{scenario:" + name + "}", "count>=0");',
    "}",
    "function report(metric, always) {",
    "  options.thresholds[metric] = (options.thresholds[metric] || []).concat(always);",
    "}",
    "",
    ...comment(t("loadTest.script.pick")),
    "function pick(sends) {",
    "  let left = (exec.scenario.iterationInTest * 0.6180339887498949 + 0.5) % 1;",
    "  for (const [id, share] of sends) {",
    "    if (left < share) return id;",
    "    left -= share;",
    "  }",
    "  return sends[sends.length - 1][0];",
    "}",
    "",
    "export default function () {",
    "  const id = pick(SENDS[exec.scenario.name]);",
    "  const request = REQUESTS[id];",
    "  const target = TARGETS[request.target];",
    "  const headers = {};",
    "  for (const [name, value] of request.headers || []) headers[name] = value;",
    "  if (target.token) {",
    // The token given for the test is the one that counts, and there's only one such header.
    '    for (const name in headers) if (name.toLowerCase() === "authorization") delete headers[name];',
    '    headers["Authorization"] = "Bearer " + target.token;',
    "  }",
    // A type of its own, such as "application/vnd.shop+json", stays, and there's only one such header.
    '  const typed = Object.keys(headers).some((name) => name.toLowerCase() === "content-type");',
    '  if (request.body && !typed) headers["Content-Type"] = "application/json";',
    "  const query = (request.query || [])",
    '    .map(([name, value]) => encodeURIComponent(name) + "=" + encodeURIComponent(value))',
    '    .join("&");',
    '  const url = target.url + request.path + (query ? "?" + query : "");',
    "  const body = request.body ? JSON.stringify(request.body) : null;",
    "  const answer = http.request(request.method, url, body, {",
    "    headers,",
    `    timeout: request.timeout || "${TIMEOUT_MS / 1000}s",`,
    '    tags: { request: id, name: request.method + " " + request.path },',
    "  });",
    "  const end = outcome(answer);",
    "  counters[end].add(1, { request: id });",
    '  if (end !== "answered") counters.lost.add(1, { request: id });',
    "}",
    "",
    "function outcome(answer) {",
    // k6's own number for a request that took too long.
    '  if (answer.error_code === 1050) return "timed_out";',
    '  if (answer.status >= 200 && answer.status < 400) return "answered";',
    '  if (answer.status === 429 || answer.status === 503) return "refused";',
    '  if (answer.status >= 400 && answer.status < 500) return "not_accepted";',
    '  return "failed";',
    "}",
    "",
    ...comment(t("loadTest.script.summary")),
    "export function handleSummary(data) {",
    "  const results = {",
    `    format: ${quote(RESULTS_FORMAT)},`,
    `    simulation: { id: ${quote(plan.simulation.id)}, title: ${quote(plan.simulation.title)} },`,
    `    plan: ${quote(plan.id)},`,
    `    sources: ${object(plan.sources.map((s) => [s.tag, quote(s.node)]))},`,
    `    targets: ${object(plan.targets.map((s) => [s.tag, quote(s.node)]))},`,
    "    requests: {",
    ...plan.requests.map(
      (r) =>
        `      ${r.tag}: { source: ${quote(r.source)}, edge: ${quote(r.edge)}, name: ${quote(`${r.method} ${r.path}`)} },`,
    ),
    "    },",
    `    scenarios: ${object(plan.scenarios.map((s) => [s.name, quote(s.source)]))},`,
    "    durationMs: data.state ? data.state.testRunDurationMs : (data.config || {}).duration * 1000,",
    // The second is k6's newer format, for those who switched it on.
    "    metrics: data.metrics || (data.results || {}).metrics,",
    "  };",
    "  return {",
    `    ${quote(results)}: JSON.stringify(results, null, 1),`,
    "    stdout: summary(data.metrics || {}),",
    "  };",
    "}",
    "",
    "function summary(metrics) {",
    "  const value = (name, key) => ((metrics[name] || {}).values || {})[key] || 0;",
    "  const lines = [",
    '    "requests   " + value("http_reqs", "count"),',
    '    "answered   " + value("answered", "count"),',
    '    "lost       " + value("lost", "count"),',
    '    "not sent   " + value("dropped_iterations", "count"),',
    '    "median     " + Math.round(value("http_req_duration", "med")) + " ms",',
    '    "p95        " + Math.round(value("http_req_duration", "p(95)")) + " ms",',
    "  ];",
    "  for (const name in metrics) {",
    "    const checks = metrics[name].thresholds || {};",
    "    for (const check in checks) {",
    "      if (/>=0$/.test(check)) continue;",
    '      lines.push((checks[check].ok ? "passed     " : "FAILED     ") + name + " " + check);',
    "    }",
    "  }",
    `  return "\\n" + lines.join("\\n") + "\\n\\n" + ${quote(results)} + "\\n";`,
    "}",
    "",
  ];
  return out.join("\n");
}
