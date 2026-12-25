import { getStencil } from "../stencils/registry";
import { stencilRole } from "../stencils/roles";
import { isDenyRule } from "../stencils/netDevices";
import { cleanText } from "../report/clean";
import { brokerRole } from "../model/brokerRoutes";
import { flowEdges, looksLikeCredential } from "../model/relations";
import type { DiagramEdge, DiagramFile, DiagramNode, Expectation, Simulation, TimelineAction } from "../model/types";
import { callPolicy } from "../sim/callPolicy";
import { compileFilter, compileMix, compileRoutes, matchesRequest } from "../sim/routeMatching";
import { acceptsType, simulationSetup } from "../sim/topology";
import type { EdgeSimProps, NodeSimProps } from "../sim/types";
import { resolveMultiplier } from "../sim/units";
import { countOf, endOf, loadOf, MIN_BURST_MS, peakOf, peakTogether, startOf, steadyRate, type Load } from "./load";

// What a saved simulation asks of the real system, as far as a client outside it can send it and see it
// (docs/research/load-test.md). Pure: the script (./script.ts), the dialog and the comparison all read this one plan.

/** The simulation's own limit (src/sim/simulation.ts). */
const MAX_MS = 600_000;
/** Virtual users are reserved for this much waiting at the peak: k6 needs one for each request on its way. */
const WAIT_MS = 1000;
export const MAX_VUS = 2000;
/** From here on, one computer may not be able to send it. */
export const HIGH_RATE = 5000;
const BODY = /^(?:POST|PUT|PATCH)$/;

/** A client whose requests are in the script. `tag` names it in the script and in the results: "s1". */
export interface SourcePlan {
  tag: string;
  node: string;
  label: string;
}
export interface TargetPlan {
  tag: string;
  node: string;
  label: string;
  /** The environment variables with its address and its token. */
  url: string;
  token: string;
  /** Somebody else's service. */
  outside: boolean;
  /** Every request it gets is in the script, so a client's numbers are all of its numbers. */
  covered: boolean;
}
/** A header or query value. A secret one is read from the environment variable `env`. */
export type Field = { name: string } & ({ value: string } | { env: string });
export interface RequestPlan {
  tag: string;
  source: string;
  target: string;
  edge: string;
  method: string;
  path: string;
  query: Field[];
  headers: Field[];
  body: boolean;
  /** How the client waits for an answer, if the diagram says. */
  timeoutMs?: number;
}
export interface ScenarioPlan {
  /** Letters, digits, "_" and "-": all k6 allows. */
  name: string;
  source: string;
  target: string;
  /** What a person called this traffic, if they did. */
  label?: string;
  load: Load;
  requests: { tag: string; share: number }[];
  vus: number;
}

/** What of a source's or a target's answers an expectation is about, in the script's own measurements. */
export type Seen = "p95" | "p50" | "timedOut" | "lost" | "failed" | "refused" | "answered" | "rate";
/** Why a client can't check an expectation. */
export type Unseen =
  /** Something inside the system, or a number only its own monitoring has. */
  | "inside"
  /** Others call it too, so a client's numbers are only part of it. */
  | "others"
  /** None of the traffic in the script goes there. */
  | "notSent"
  /** It is about one moment, and k6 looks at the whole test. */
  | "moment"
  /** A rate that changes has no single value to check. */
  | "changing";
export type CheckPlan = { expectation: Expectation } & (
  { tag: string; seen: Seen; /** What a rate has to be counted over. */ seconds?: number } | { why: Unseen }
);

/** Something to know about the script; ./words.ts says it. */
export type Note =
  // Left out
  | { kind: "startsInside"; node: string }
  | { kind: "noConnection"; node: string }
  | { kind: "message"; from: string; to: string }
  | { kind: "store"; from: string; to: string }
  | { kind: "denied"; from: string; to: string }
  | { kind: "retries"; from: string; to: string }
  | { kind: "step"; atMs: number; action: TimelineAction }
  // To fill in or check
  | { kind: "noAddress"; to: string }
  | { kind: "parameter"; count: number }
  | { kind: "body"; count: number }
  | { kind: "host"; host: string; to: string }
  // To take care with
  | { kind: "outside"; to: string }
  | { kind: "highRate"; rate: number }
  | { kind: "manyUsers" }
  | { kind: "burst" };
export const LEFT_OUT: ReadonlySet<Note["kind"]> = new Set([
  "startsInside",
  "noConnection",
  "message",
  "store",
  "denied",
  "retries",
  "step",
]);

export interface LoadPlan {
  diagram: string;
  simulation: { id: string; title: string };
  sources: SourcePlan[];
  targets: TargetPlan[];
  requests: RequestPlan[];
  scenarios: ScenarioPlan[];
  checks: CheckPlan[];
  notes: Note[];
  /** Until the last request starts. */
  endMs: number;
  count: number;
  peak: number;
  /** Says whether a results file is about this same plan. */
  id: string;
}

interface Entry {
  node: string;
  type?: string;
  label?: string;
  shape: Simulation["traffic"][number]["shape"];
}

/** Letters and digits of a name, for identifiers: "Café – web" is "Cafe_web". Nothing left of "الدفع". */
const ascii = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^0-9A-Za-z]+/g, "_")
    .slice(0, 40)
    .replace(/^_+|_+$/g, "");

const SECRET_NAME =
  /auth|cookie|token|secret|passw|pwd|session|credential|signature|(?:api|access|private|subscription)[-_]?key|^x-.*-key$|^(?:key|sig|jwt)$/i;
/** The client makes these itself, or they would send the request somewhere else. */
const OWN_HEADER = /^(?:host|content-length|transfer-encoding|connection)$/i;

function fields(entries: Record<string, string> | undefined, headers: boolean): Field[] {
  return Object.entries(entries ?? {}).flatMap(([name, value]): Field[] => {
    if (headers && (OWN_HEADER.test(name) || /[\r\n]/.test(value))) return [];
    return SECRET_NAME.test(name) || looksLikeCredential(value) || /^(?:basic|bearer)\s/i.test(value)
      ? [{ name, env: ascii(name).toUpperCase() || "SECRET" }]
      : [{ name, value }];
  });
}

/** A path to ask for: each parameter is 1. Never a way to another host, whatever a file says. */
function pathOf(path: string): { path: string; filled: boolean } {
  let filled = false;
  const real = path.replace(/\{[^{}/]*\}|(?<=\/):[A-Za-z_]\w*/g, () => {
    filled = true;
    return "1";
  });
  let encoded: string;
  try {
    encoded = encodeURI(real)
      .replace(/%25([0-9a-f]{2})/gi, "%$1")
      .replace(/#/g, "%23");
  } catch {
    // Half of a surrogate pair.
    encoded = "/";
  }
  return { path: `/${encoded.replace(/^\/+/, "")}`, filled };
}

const LABEL = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[^\s?#]*)$/;

interface Address {
  key: string;
  method: string;
  path: string;
  host?: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  share: number;
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown) => cleanText(String(value ?? "")).trim();

function hash(value: unknown): string {
  const s = JSON.stringify(value);
  let [a, b] = [2166136261, 5381];
  for (let i = 0; i < s.length; i++) {
    a = Math.imul(a ^ s.charCodeAt(i), 16777619);
    b = (Math.imul(b, 33) + s.charCodeAt(i)) | 0;
  }
  return [a, b].map((n) => (n >>> 0).toString(16).padStart(8, "0")).join("");
}

export function planLoadTest(diagram: DiagramFile, simulation: Simulation): LoadPlan {
  const setup = simulationSetup(diagram, simulation);
  const nodes = new Map(
    setup.diagram.nodes.map((n): [string, DiagramNode] => [
      n.id,
      setup.props[n.id] ? { ...n, props: { ...n.props, ...setup.props[n.id] } } : n,
    ]),
  );
  const edges = flowEdges(setup.diagram.edges).filter((e) => nodes.has(e.from) && nodes.has(e.to));
  const routes = compileRoutes(diagram.planning);
  const routeOf = new Map((diagram.planning?.requestRoutes ?? []).map((r) => [r.id, r]));
  const role = (id: string) => stencilRole(nodes.get(id)!.stencil);
  const name = (id: string) => text(nodes.get(id)!.label) || text(getStencil(nodes.get(id)!.stencil).label) || id;

  const endMs = Math.min(MAX_MS, simulation.durationMs ?? MAX_MS);
  const factor = resolveMultiplier(simulation.multipliers?.traffic);
  const timeline = [...(simulation.timeline ?? [])].sort((a, b) => a.atMs - b.atMs);
  const entries: Entry[] = [
    ...simulation.traffic.map((p) => ({ node: p.node, type: p.messageType, label: p.label, shape: p.shape })),
    ...timeline.flatMap(({ atMs, action }): Entry[] =>
      action.do === "inject"
        ? [
            {
              node: action.node,
              type: action.messageType,
              shape: { kind: "burst", count: action.count, atMs, spreadMs: action.spreadMs },
            },
          ]
        : [],
    ),
  ].filter((e) => nodes.has(e.node));

  const notes = new Map<string, Note>();
  const note = (n: Note) => void notes.set(JSON.stringify(n), n);
  const sources = new Map<string, SourcePlan>();
  const targets = new Map<string, TargetPlan>();
  const requests = new Map<string, RequestPlan>();
  const scenarios: ScenarioPlan[] = [];
  const sent = new Set<string>();
  let [parameters, bodies] = [0, 0];

  /** What a connection sends, and which part of its source's messages that is. */
  const addressesOf = (edge: DiagramEdge, type: string): Address[] => {
    const props = (edge.props ?? {}) as EdgeSimProps;
    if (!acceptsType(props.filter, type)) return [];
    const mix = compileMix((nodes.get(edge.from)!.props as NodeSimProps | undefined)?.trafficMix, routes);
    const filter = compileFilter(props.requestFilter);
    const rows = mix
      ? mix.routes.flatMap((r, i) =>
          mix.proportions[i] > 0 && (!filter || matchesRequest(filter, r))
            ? [{ id: r.id, share: mix.proportions[i] }]
            : [],
        )
      : filter
        ? []
        : [{ id: undefined, share: 1 }];
    const total = rows.reduce((sum, r) => sum + r.share, 0);
    if (!(total > 0)) return [];
    const own = routes && props.requestRouteId ? routeOf.get(props.requestRouteId) : undefined;
    if (own) return [{ key: own.id, ...own.address, share: total }];
    if (mix) return rows.map((r) => ({ key: r.id!, ...routeOf.get(r.id!)!.address, share: r.share }));
    const endpoint = list((nodes.get(edge.to)!.props as NodeSimProps | undefined)?.endpoints).find(
      (e) => (e as { id?: unknown }).id === props.endpointId,
    ) as { method: string; path: string } | undefined;
    if (props.endpointId && endpoint) return [{ key: "", method: endpoint.method, path: endpoint.path, share: 1 }];
    const label = LABEL.exec(text(edge.label));
    if (label) return [{ key: "", method: label[1], path: label[2], share: 1 }];
    note({ kind: "noAddress", to: name(edge.to) });
    return [{ key: "", method: "GET", path: "/", share: 1 }];
  };

  for (const entry of entries) {
    if (!loadOf(entry.shape, factor, endMs)) continue;
    if (role(entry.node) !== "source") {
      note({ kind: "startsInside", node: name(entry.node) });
      continue;
    }
    const out = edges.filter((e) => e.from === entry.node);
    if (!out.length) note({ kind: "noConnection", node: name(entry.node) });
    const own = nodes.get(entry.node)!;
    const type = String(entry.type ?? own.props?.messageType ?? (own.label || "Message"));
    for (const edge of out) {
      const props = (edge.props ?? {}) as EdgeSimProps;
      const share = typeof props.share === "number" && Number.isFinite(props.share) ? Math.min(1, props.share) : 1;
      if (!(share > 0) || !acceptsType(props.filter, type)) continue;
      const ends = { from: name(edge.from), to: name(edge.to) };
      const at = role(edge.to);
      if (isDenyRule(edge.props)) {
        note({ kind: "denied", ...ends });
        continue;
      }
      if (edge.kind !== "sync" || brokerRole(at)) {
        note({ kind: "message", ...ends });
        continue;
      }
      // A database speaks its own protocol, unless the diagram says what to ask it for (a search index, a bucket).
      const spoken = !!props.requestRouteId || !!props.endpointId || LABEL.test(text(edge.label));
      if (at === "store" && !spoken) {
        note({ kind: "store", ...ends });
        continue;
      }
      const addresses = addressesOf(edge, type);
      const total = addresses.reduce((sum, a) => sum + a.share, 0);
      const load = loadOf(entry.shape, factor * share * total, endMs);
      if (!load) continue;

      const source = sources.get(entry.node) ?? {
        tag: `s${sources.size + 1}`,
        node: entry.node,
        label: name(entry.node),
      };
      sources.set(entry.node, source);
      let target = targets.get(edge.to);
      if (!target) {
        const stencil = nodes.get(edge.to)!.stencil;
        target = {
          tag: `t${targets.size + 1}`,
          node: edge.to,
          label: name(edge.to),
          url: "",
          token: "",
          outside: at === "sink" || stencil === "generic.external-api",
          covered: false,
        };
        targets.set(edge.to, target);
        if (target.outside) note({ kind: "outside", to: target.label });
      }
      sent.add(edge.id);
      const caller = callPolicy(own.stencil, props.caller);
      if ((props.caller?.retry?.maxAttempts ?? 1) > 1) note({ kind: "retries", ...ends });

      const picked = addresses.map((a) => {
        const key = JSON.stringify([edge.id, a.key]);
        const known = requests.get(key);
        if (known) return { tag: known.tag, share: a.share / total };
        const { path, filled } = pathOf(a.path);
        const body = BODY.test(a.method);
        const request: RequestPlan = {
          tag: `r${requests.size + 1}`,
          source: source.tag,
          target: target.tag,
          edge: edge.id,
          method: a.method,
          path,
          query: fields(a.query, false),
          headers: fields(a.headers, true),
          body,
          ...(caller.deadlineMs ? { timeoutMs: Math.round(caller.deadlineMs) } : {}),
        };
        if (filled) parameters++;
        if (body) bodies++;
        if (a.host) note({ kind: "host", host: text(a.host), to: target.label });
        requests.set(key, request);
        return { tag: request.tag, share: a.share / total };
      });
      const wanted = Math.ceil((peakOf(load) * Math.min(caller.deadlineMs ?? WAIT_MS, WAIT_MS)) / 1000) + 1;
      if (wanted > MAX_VUS) note({ kind: "manyUsers" });
      if (load.kind === "burst" && load.spreadMs < MIN_BURST_MS && load.count > 1) note({ kind: "burst" });
      scenarios.push({
        name: `${ascii(source.label) || "client"}_${scenarios.length + 1}`,
        source: source.tag,
        target: target.tag,
        ...(entry.label ? { label: text(entry.label) } : {}),
        load,
        requests: picked,
        vus: Math.min(MAX_VUS, Math.max(2, wanted)),
      });
    }
  }

  const all = [...targets.values()];
  const taken = new Set<string>();
  for (const target of all) {
    let suffix = all.length > 1 ? ascii(target.label).toUpperCase() || target.tag.toUpperCase() : "";
    if (taken.has(suffix)) suffix = `${suffix}_${target.tag.toUpperCase()}`;
    taken.add(suffix);
    target.url = suffix ? `BASE_URL_${suffix}` : "BASE_URL";
    target.token = suffix ? `AUTH_TOKEN_${suffix}` : "AUTH_TOKEN";
    target.covered = edges.every(
      (e) =>
        e.to !== target.node ||
        sent.has(e.id) ||
        isDenyRule(e.props) ||
        (role(e.from) === "source" && !entries.some((x) => x.node === e.from)),
    );
  }

  for (const { atMs, action } of timeline)
    if (action.do === "fault" || action.do === "status" || action.do === "props")
      if (atMs < endMs) note({ kind: "step", atMs, action });
  if (parameters) note({ kind: "parameter", count: parameters });
  if (bodies) note({ kind: "body", count: bodies });
  const loads = scenarios.map((s) => s.load);
  const peak = peakTogether(loads);
  if (peak >= HIGH_RATE) note({ kind: "highRate", rate: peak });

  const checks = scenarios.length
    ? (simulation.expectations ?? []).map((expectation) => ({
        expectation,
        ...checkOf(expectation, sources, targets, scenarios, simulation.durationMs),
      }))
    : [];
  const plan = {
    sources: [...sources.values()],
    targets: all,
    requests: [...requests.values()],
    scenarios,
    checks,
  };
  return {
    diagram: text(diagram.title),
    simulation: { id: simulation.id, title: text(simulation.title) || simulation.id },
    ...plan,
    notes: [...notes.values()],
    endMs: Math.max(0, ...loads.map(endOf)),
    count: loads.reduce((sum, l) => sum + countOf(l), 0),
    peak,
    id: hash([
      plan.sources.map((s) => s.node),
      all.map((t) => t.node),
      plan.requests,
      scenarios.map((s) => [s.source, s.target, s.load, s.requests]),
      checks.map(({ expectation: { metric, op, value, when } }) => [metric, op, value, when]),
    ]),
  };
}

const AT_SOURCE: Partial<Record<string, Seen>> = {
  p95: "p95",
  p50: "p50",
  timedOut: "timedOut",
  dropped: "lost",
  goodput: "rate",
  throughput: "rate",
};
const AT_TARGET: Partial<Record<string, Seen>> = {
  p95: "p95",
  p50: "p50",
  failed: "failed",
  rejected: "refused",
  processed: "answered",
  throughput: "rate",
};

function checkOf(
  { metric, op, value, when }: Expectation,
  sources: ReadonlyMap<string, SourcePlan>,
  targets: ReadonlyMap<string, TargetPlan>,
  scenarios: readonly ScenarioPlan[],
  stopsAt: number | undefined,
): { tag: string; seen: Seen; seconds?: number } | { why: Unseen } {
  if (!("node" in metric) || !Number.isFinite(value)) return { why: "inside" };
  const source = sources.get(metric.node);
  const target = targets.get(metric.node);
  const seen = source ? AT_SOURCE[metric.field] : AT_TARGET[metric.field];
  if (!seen) return { why: "inside" };
  if (!source && !target) return { why: "notSent" };
  if (target && !source && !target.covered) return { why: "others" };
  const least = op === ">=" || op === ">";
  // "At some point" is the same as "at the end" for a count that only rises towards it.
  if (when === "at" || (when === "eventually" && !(least && seen !== "p95" && seen !== "p50")))
    return { why: "moment" };
  const tag = (source ?? target)!.tag;
  if (seen !== "rate") return { tag, seen };
  const own = scenarios.filter((s) => s.source === tag || s.target === tag);
  const [first] = own;
  if (
    own.some(
      ({ load }) =>
        steadyRate(load) === undefined ||
        startOf(load) !== startOf(first.load) ||
        endOf(load) !== endOf(first.load) ||
        // As the simulation measures it: over seconds, not in the first moments.
        endOf(load) - startOf(load) < 5000,
    )
  )
    return { why: "changing" };
  // The simulation looks at the rate of the last seconds: nothing, if the traffic has ended by then.
  const asked = when ?? "end";
  if (asked === "end" ? stopsAt === undefined || endOf(first.load) < stopsAt : asked === "always" && least)
    return { why: "moment" };
  return { tag, seen, seconds: (endOf(first.load) - startOf(first.load)) / 1000 };
}
