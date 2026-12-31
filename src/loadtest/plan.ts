import { getStencil } from "../stencils/registry";
import { stencilRole } from "../stencils/roles";
import { isDenyRule } from "../stencils/netDevices";
import { cleanText } from "../report/clean";
import { brokerRole } from "../model/brokerRoutes";
import { flowEdges } from "../model/relations";
import type { DiagramEdge, DiagramFile, DiagramNode, Expectation, Simulation, TimelineAction } from "../model/types";
import { callPolicy } from "../sim/callPolicy";
import { compileFilter, compileMix, compileRoutes, matchesRequest } from "../sim/routeMatching";
import { acceptsType, simulationSetup } from "../sim/topology";
import type { EdgeSimProps, NodeSimProps } from "../sim/types";
import { resolveMultiplier } from "../sim/units";
import { countOf, endOf, loadOf, MIN_BURST_MS, peakOf, peakTogether, startOf, steadyRate, type Load } from "./load";
import { checkRequest, readableRoutes, variables, type Address, type RawField } from "./request";

// What a saved simulation asks of the real system, as far as a client outside it can send it and see it
// (docs/research/load-test.md). Pure: the script (./script.ts), the dialog and the comparison all read this one plan.

/** The simulation's own limit (src/sim/simulation.ts). */
const MAX_MS = 600_000;
/**
 * k6 needs a virtual user for each request on its way. It starts more when it runs out, but gives up the requests that
 * are due meanwhile. So those for answers of two seconds, or three times what the diagram says, are there from the start.
 */
const LEAST_WAIT_MS = 2000;
const WAIT_FACTOR = 3;
/** How long the script waits for an answer where the diagram doesn't say: k6's own limit. */
export const TIMEOUT_MS = 60_000;
export const MAX_VUS = 2000;
/** From here on, one computer may not be able to send it. */
export const HIGH_RATE = 5000;
/** More than k6 sends from any one computer. */
const MAX_RATE = 100_000;
const BODY = /^(?:POST|PUT|PATCH)$/;

/** A client whose requests are in the script. `tag` names it in the script and in the results: "s1". */
export interface SourcePlan {
  tag: string;
  node: string;
  label: string;
  /** Some of its calls aren't in the script, so the simulation's times and errors for it are about more. */
  partly: boolean;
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
  /** Virtual users from the start, and the most there can be. */
  vus: number;
  maxVus: number;
}

/** What of a source's or a target's answers an expectation is about, in the script's own measurements. */
export type Seen = "p95" | "p50" | "timedOut" | "lost" | "failed" | "refused" | "answered" | "rate";
/** Why a client can't check an expectation. */
export type Unseen =
  /** Something inside the system, or a number only its own monitoring has. */
  | "inside"
  /** Others call it too, so a client's numbers are only part of it. */
  | "others"
  /** Some of what it sends or gets isn't in the script. */
  | "partly"
  /** None of the traffic in the script goes there. */
  | "notSent"
  /** It is about one moment, and k6 looks at the whole test. */
  | "moment"
  /** A rate that changes has no single value to check. */
  | "changing"
  /** It compares with something that isn't a number, or in a way there isn't. */
  | "unclear";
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
  /** Its method or path isn't one, or has a secret in it. */
  | { kind: "request"; from: string; to: string }
  /** A header or a query value no request can have. */
  | { kind: "field"; from: string; to: string; name: string }
  | { kind: "tooFew"; from: string; to: string }
  | { kind: "tooMany"; from: string; to: string }
  /** The simulation isn't in a shape the app knows. */
  | { kind: "unreadable" }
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
  "request",
  "field",
  "tooFew",
  "tooMany",
  "unreadable",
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

const LABEL = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+(\/[^\s?#]*)$/;

/** A request as the file has it: nothing about it is known yet. */
interface Raw {
  key: string;
  address: unknown;
  share: number;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** The entries of a list from the file that are objects at all. */
const list = <T>(value: readonly T[] | undefined): T[] => (Array.isArray(value) ? value.filter(isObject) : []) as T[];
const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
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

/** Plans the test. A simulation in a shape the app doesn't know has nothing in it to send, and the plan says so. */
export function planLoadTest(diagram: DiagramFile, simulation: Simulation): LoadPlan {
  try {
    return planOf(diagram, simulation);
  } catch {
    return {
      diagram: text(diagram.title),
      simulation: { id: String(simulation.id), title: text(simulation.title) },
      sources: [],
      targets: [],
      requests: [],
      scenarios: [],
      checks: [],
      notes: [{ kind: "unreadable" }],
      endMs: 0,
      count: 0,
      peak: 0,
      id: "",
    };
  }
}

function planOf(diagram: DiagramFile, simulation: Simulation): LoadPlan {
  const setup = simulationSetup(diagram, simulation);
  const nodes = new Map(
    setup.diagram.nodes.map((n): [string, DiagramNode] => [
      n.id,
      setup.props[n.id] ? { ...n, props: { ...n.props, ...setup.props[n.id] } } : n,
    ]),
  );
  const edges = flowEdges(setup.diagram.edges).filter((e) => nodes.has(e.from) && nodes.has(e.to));
  const routes = compileRoutes(
    diagram.planning && { ...diagram.planning, requestRoutes: readableRoutes(diagram.planning.requestRoutes) },
  );
  const routeOf = new Map(list(diagram.planning?.requestRoutes).map((r) => [r.id, r]));
  const role = (id: string) => stencilRole(nodes.get(id)!.stencil);
  const name = (id: string) => text(nodes.get(id)!.label) || text(getStencil(nodes.get(id)!.stencil).label) || id;

  const endMs = Math.min(MAX_MS, finite(simulation.durationMs) ?? MAX_MS);
  const factor = resolveMultiplier(simulation.multipliers?.traffic);
  const timeline = list(simulation.timeline)
    .filter((step) => isObject(step.action) && finite(step.atMs) !== undefined)
    .sort((a, b) => a.atMs - b.atMs);
  const entries: Entry[] = [
    ...list(simulation.traffic).map((p) => ({ node: p.node, type: p.messageType, label: p.label, shape: p.shape })),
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
  ].filter((e) => nodes.has(e.node) && isObject(e.shape));

  const notes = new Map<string, Note>();
  const note = (n: Note) => void notes.set(JSON.stringify(n), n);
  const sources = new Map<string, SourcePlan>();
  const targets = new Map<string, TargetPlan>();
  const requests = new Map<string, RequestPlan>();
  const scenarios: ScenarioPlan[] = [];
  const sent = new Set<string>();
  /** Connections with something on them that isn't in the script. */
  const left = new Set<string>();
  /** What each request asks for, until the targets' variables have their names. */
  const addressed: { request: RequestPlan; address: Address; target: TargetPlan }[] = [];
  let [parameters, bodies] = [0, 0];

  const asks = new Map<string, string[]>();
  for (const { kind, from, to } of edges) {
    if (kind !== "sync") continue;
    const own = asks.get(from);
    if (own) own.push(to);
    else asks.set(from, [to]);
  }
  const works = new Map<string, number>();
  /**
   * How long an answer takes by the diagram's own times: the component's, and those of everything it asks. Each is added
   * up once, after what it asks, however many ways lead to it. In a circle, a way back counts nothing: the sum can be
   * short there, and k6 starts with fewer users of the same most.
   */
  const workOf = (id: string): number => {
    const stack = [id];
    const open = new Set<string>();
    for (let at = stack.at(-1); at !== undefined; at = stack.at(-1)) {
      const next = asks.get(at) ?? [];
      if (!works.has(at)) {
        works.set(at, 0);
        open.add(at);
        for (const to of next) if (!works.has(to)) stack.push(to);
        continue;
      }
      stack.pop();
      if (!open.delete(at)) continue;
      const own = Math.max(0, finite(nodes.get(at)!.props?.latencyMs) ?? 0);
      works.set(
        at,
        Math.min(
          TIMEOUT_MS,
          next.reduce((sum, to) => sum + works.get(to)!, own),
        ),
      );
    }
    return works.get(id)!;
  };

  /** What a connection sends, and which part of its source's messages that is. */
  const addressesOf = (edge: DiagramEdge, type: string): Raw[] => {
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
    if (own) return [{ key: own.id, address: own.address, share: total }];
    if (mix) return rows.map((r) => ({ key: r.id!, address: routeOf.get(r.id!)!.address, share: r.share }));
    const endpoint = list((nodes.get(edge.to)!.props as NodeSimProps | undefined)?.endpoints).find(
      (e) => e.id === props.endpointId,
    );
    if (props.endpointId && endpoint) return [{ key: "", address: endpoint, share: 1 }];
    const label = LABEL.exec(text(edge.label));
    if (label) return [{ key: "", address: { method: label[1], path: label[2] }, share: 1 }];
    note({ kind: "noAddress", to: name(edge.to) });
    return [{ key: "", address: { method: "GET", path: "/" }, share: 1 }];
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
      const leave = (kind: "message" | "store" | "request" | "tooFew" | "tooMany") => {
        note({ kind, ...ends });
        left.add(edge.id);
      };
      const at = role(edge.to);
      if (isDenyRule(edge.props)) {
        // Nothing gets there, so nothing is missing from the script. ./play.ts leaves its answers out too.
        note({ kind: "denied", ...ends });
        continue;
      }
      if (edge.kind !== "sync" || brokerRole(at)) {
        leave("message");
        continue;
      }
      // A database speaks its own protocol, unless the diagram says what to ask it for (a search index, a bucket).
      const spoken = !!props.requestRouteId || !!props.endpointId || LABEL.test(text(edge.label));
      if (at === "store" && !spoken) {
        leave("store");
        continue;
      }
      // What can't be asked for is left out with its share of the traffic: the rest is sent as often as planned.
      const addresses = addressesOf(edge, type).flatMap((raw) => {
        const { address, odd } = checkRequest(isObject(raw.address) ? raw.address : {});
        if (!address) {
          leave("request");
          return [];
        }
        for (const what of odd) note({ kind: "field", ...ends, name: text(what) || "…" });
        return [{ ...address, key: raw.key, share: raw.share }];
      });
      const total = addresses.reduce((sum, a) => sum + a.share, 0);
      const load = loadOf(entry.shape, factor * share * total, endMs);
      if (!load) continue;
      if (!(peakOf(load) <= MAX_RATE)) {
        leave("tooMany");
        continue;
      }
      if (countOf(load) < 1) {
        leave("tooFew");
        continue;
      }

      const source = sources.get(entry.node) ?? {
        tag: `s${sources.size + 1}`,
        node: entry.node,
        label: name(entry.node),
        partly: false,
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
      const deadline = finite(callPolicy(own.stencil, props.caller).deadlineMs);
      const timeoutMs = deadline && deadline >= 1 ? Math.min(MAX_MS, Math.round(deadline)) : undefined;
      if ((props.caller?.retry?.maxAttempts ?? 1) > 1) note({ kind: "retries", ...ends });

      const picked = addresses.map((a) => {
        const key = JSON.stringify([edge.id, a.key]);
        const known = requests.get(key);
        if (known) return { tag: known.tag, share: a.share / total };
        const body = BODY.test(a.method);
        const request: RequestPlan = {
          tag: `r${requests.size + 1}`,
          source: source.tag,
          target: target.tag,
          edge: edge.id,
          method: a.method,
          path: a.path,
          query: [],
          headers: [],
          body,
          ...(timeoutMs ? { timeoutMs } : {}),
        };
        if (a.filled) parameters++;
        if (body) bodies++;
        if (a.host) note({ kind: "host", host: a.host, to: target.label });
        addressed.push({ request, address: a, target });
        requests.set(key, request);
        return { tag: request.tag, share: a.share / total };
      });
      // After its deadline a request is given up, so nobody has to wait for more than that. And there are never more on
      // their way than are sent at all.
      const longest = timeoutMs ?? TIMEOUT_MS;
      const users = (waitMs: number) =>
        Math.max(2, Math.min(countOf(load) + 1, Math.ceil((peakOf(load) * waitMs) / 1000) + 1));
      const wanted = users(Math.min(longest, Math.max(LEAST_WAIT_MS, WAIT_FACTOR * workOf(edge.to))));
      if (wanted > MAX_VUS) note({ kind: "manyUsers" });
      if (load.kind === "burst" && load.spreadMs < MIN_BURST_MS && load.count > 1) note({ kind: "burst" });
      scenarios.push({
        name: `${ascii(source.label) || "client"}_${scenarios.length + 1}`,
        source: source.tag,
        target: target.tag,
        ...(entry.label ? { label: text(entry.label) } : {}),
        load,
        requests: picked,
        vus: Math.min(MAX_VUS, wanted),
        maxVus: Math.min(MAX_VUS, users(longest)),
      });
    }
  }

  const all = [...targets.values()];
  // Each target has a name of its own, and its secrets have that name in theirs, before "__". No cleaned name has two "_"
  // in a row, so whatever the diagram calls things, a variable belongs to one target and to one of its fields.
  const unique = variables();
  for (const target of all) {
    const own = all.length > 1 ? unique(ascii(target.label).toUpperCase() || target.tag.toUpperCase()) : "";
    target.url = own ? `BASE_URL_${own}` : "BASE_URL";
    target.token = own ? `AUTH_TOKEN_${own}` : "AUTH_TOKEN";
    const field = variables();
    const names = new Map<string, string>();
    const named = (kind: string, f: RawField, i: number, all: readonly RawField[]): Field => {
      if ("value" in f) return f;
      // Two secrets under one name in one request are two secrets.
      const nth = all.slice(0, i).filter((x) => x.name === f.name).length;
      const key = JSON.stringify([kind, kind === "header" ? f.name.toLowerCase() : f.name, nth]);
      if (!names.has(key)) names.set(key, field(ascii(f.name).toUpperCase() || "VALUE"));
      return { name: f.name, env: `SECRET_${own ? `${own}__` : ""}${names.get(key)}` };
    };
    for (const { request, address, target: at } of addressed)
      if (at === target) {
        request.query = address.query.map((...f) => named("query", ...f));
        request.headers = address.headers.map((...f) => named("header", ...f));
      }
    target.covered = edges.every(
      (e) =>
        e.to !== target.node ||
        (sent.has(e.id) && !left.has(e.id)) ||
        isDenyRule(e.props) ||
        (role(e.from) === "source" && !entries.some((x) => x.node === e.from)),
    );
  }

  for (const source of sources.values())
    source.partly = edges.some((e) => e.from === source.node && e.kind === "sync" && left.has(e.id));

  for (const { atMs, action } of timeline)
    if (action.do === "fault" || action.do === "status" || action.do === "props")
      if (atMs < endMs) note({ kind: "step", atMs, action });
  if (parameters) note({ kind: "parameter", count: parameters });
  if (bodies) note({ kind: "body", count: bodies });
  const loads = scenarios.map((s) => s.load);
  const peak = peakTogether(loads);
  if (peak >= HIGH_RATE) note({ kind: "highRate", rate: peak });

  const checks = scenarios.length
    ? list(simulation.expectations).map((expectation) => ({
        expectation: { ...expectation, label: text(expectation.label) || "…" },
        ...checkOf(
          expectation,
          sources,
          targets,
          scenarios,
          simulation.durationMs,
          (id) => left.size > 0 && edges.some((e) => left.has(e.id) && (e.from === id || e.to === id)),
        ),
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
      // With what is behind it: a test of a service with a database says nothing about one without.
      all.map((t) => [
        t.node,
        nodes.get(t.node)!.stencil,
        t.covered,
        edges
          .filter((e) => e.from === t.node)
          .map((e) => [e.to, e.kind])
          .sort(),
      ]),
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

const OPS: ReadonlySet<unknown> = new Set(["<", "<=", "==", ">=", ">"]);

function checkOf(
  { metric, op, value, when }: Expectation,
  sources: ReadonlyMap<string, SourcePlan>,
  targets: ReadonlyMap<string, TargetPlan>,
  scenarios: readonly ScenarioPlan[],
  stopsAt: number | undefined,
  /** Whether something on a node's connections isn't in the script. */
  incomplete: (node: string) => boolean,
): { tag: string; seen: Seen; seconds?: number } | { why: Unseen } {
  if (!isObject(metric) || !OPS.has(op) || typeof value !== "number" || !(value >= 0 && value < 1e12))
    return { why: "unclear" };
  if (!("node" in metric)) return { why: "inside" };
  const source = sources.get(metric.node);
  const target = targets.get(metric.node);
  const fields = source ? AT_SOURCE : AT_TARGET;
  const seen = Object.hasOwn(fields, metric.field) ? fields[metric.field] : undefined;
  if (!seen) return { why: "inside" };
  if (!source && !target) return { why: "notSent" };
  if (source?.partly || (seen === "rate" && incomplete(metric.node)) || (target && !source && incomplete(metric.node)))
    return { why: "partly" };
  if (target && !source && !target.covered) return { why: "others" };
  const least = op === ">=" || op === ">";
  // The simulation looks at every moment, k6 at the whole test. That's the same only for a count, which never falls: it
  // reached a number at some point if it has at the end, and was always below one if it still is.
  const counted = seen !== "p95" && seen !== "p50" && seen !== "rate";
  const most = op === "<" || op === "<=" || (op === "==" && value === 0);
  if (when === "at" || (when === "eventually" && !(counted && least)) || (when === "always" && !(counted && most)))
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
  if (stopsAt === undefined || endOf(first.load) < stopsAt) return { why: "moment" };
  return { tag, seen, seconds: (endOf(first.load) - startOf(first.load)) / 1000 };
}
