import type { ApiBehaviour, ApiEndpoint } from "../model/admission";
import { localRateQuota } from "../model/admissionPresets";
import { MAX_ENDPOINTS, validAdmissionData } from "../model/admissionSchema";
import type { DiagramFile } from "../model/types";
import { appendOpenApiEndpoints, endpointImportTarget } from "./openApiEndpoints";
import { keyFor } from "./openApiKey";

export type EndpointDraft = {
  method: ApiEndpoint["method"];
  path: string;
  latency: string;
  concurrency: string;
  errors: string;
  rate: string;
};

function localRate(behaviour?: ApiBehaviour) {
  return behaviour?.quotas?.find(
    (q) => q.unit === "requests" && !q.sharedGroup && q.windowMs === 1000 && /^local-rate(?:-\d+)?$/.test(q.id),
  );
}

export function endpointDraft(endpoint?: ApiEndpoint): EndpointDraft {
  const api = endpoint?.behaviour;
  return {
    method: endpoint?.method ?? "GET",
    path: endpoint?.path ?? "",
    latency: String(api?.latencyMs ?? ""),
    concurrency: String(api?.maxInFlight ?? ""),
    errors: api?.errorRate === undefined ? "" : String(Number((api.errorRate * 100).toPrecision(15))),
    rate: String(localRate(api)?.amount ?? ""),
  };
}

export function canEditRate(stencil: string, endpoint?: ApiEndpoint) {
  const api = endpoint?.behaviour;
  // An explicit quota array on Stripe would suppress the preset's per-address bucket.
  return !!localRate(api) || ((stencil !== "stripe" || api?.quotas !== undefined) && (api?.quotas?.length ?? 0) < 32);
}

export function referenceCount(diagram: DiagramFile, nodeId: string, id: string) {
  return diagram.edges.filter((e) => e.to === nodeId && e.props?.endpointId === id).length;
}

export function removeEndpoint(diagram: DiagramFile, nodeId: string, id: string) {
  const endpoints = endpointImportTarget(diagram, nodeId);
  if (!endpoints?.some((e) => e.id === id) || referenceCount(diagram, nodeId, id)) return;
  return endpoints.filter((e) => e.id !== id);
}

function numberInRange(text: string, max: number, min = 0) {
  if (text === "") return true;
  return /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/iu.test(text) && +text >= min && +text <= max;
}

export function endpointProblem(endpoints: ApiEndpoint[], current: ApiEndpoint | undefined, draft: EndpointDraft) {
  const original = endpointDraft(current);
  if (!current && endpoints.length >= MAX_ENDPOINTS) return "full";
  if (draft.path !== original.path || draft.method !== original.method || !current) {
    if (
      !draft.path.startsWith("/") ||
      draft.path.length > 2000 ||
      /[\s?#]/u.test(draft.path) ||
      draft.path.split("/").some((s) => /[{}]/u.test(s) && !/^\{[^{}]+\}$/u.test(s))
    )
      return "path";
    if (endpoints.some((e) => e.id !== current?.id && keyFor(e.method, e.path) === keyFor(draft.method, draft.path)))
      return "duplicate";
  }
  if (!numberInRange(draft.latency, 600000)) return "latency";
  if (!numberInRange(draft.concurrency, 1e12)) return "concurrency";
  if (!numberInRange(draft.errors, 100)) return "errors";
  if (!numberInRange(draft.rate, 1e12, 0.000001)) return "rate";
}

export function saveEndpoint(diagram: DiagramFile, nodeId: string, id: string | undefined, draft: EndpointDraft) {
  const endpoints = endpointImportTarget(diagram, nodeId);
  const node = diagram.nodes.find((n) => n.id === nodeId);
  if (!endpoints || !node) return;
  const current = endpoints.find((e) => e.id === id);
  if ((id !== undefined && !current) || endpointProblem(endpoints, current, draft)) return;
  const original = endpointDraft(current);
  const api = { ...current?.behaviour };
  if (draft.latency !== original.latency) {
    if (draft.latency === "") delete api.latencyMs;
    else api.latencyMs = Number(draft.latency);
  }
  if (draft.concurrency !== original.concurrency) {
    if (draft.concurrency === "") delete api.maxInFlight;
    else api.maxInFlight = Number(draft.concurrency);
  }
  if (draft.errors !== original.errors) {
    if (draft.errors === "") delete api.errorRate;
    else api.errorRate = Number(draft.errors) / 100;
  }
  if (draft.rate !== original.rate) {
    if (!canEditRate(node.stencil, current)) return;
    const existing = localRate(api);
    const quotas = api.quotas ?? [];
    if (draft.rate === "") api.quotas = quotas.filter((q) => q !== existing);
    else if (existing) {
      const amount = Number(draft.rate);
      api.quotas = quotas.map((q) =>
        q !== existing
          ? q
          : { ...q, amount, ...(q.burst === Math.max(1, q.amount) ? { burst: Math.max(1, amount) } : {}) },
      );
    } else {
      const quota = localRateQuota(Number(draft.rate));
      let suffix = 2;
      while (quotas.some((q) => q.id === quota.id)) quota.id = "local-rate-" + suffix++;
      api.quotas = [...quotas, quota];
    }
  }
  const next = current ? [...endpoints] : appendOpenApiEndpoints(diagram, nodeId, [draft]);
  if (!next) return;
  const index = current ? endpoints.indexOf(current) : next.length - 1;
  next[index] = {
    id: next[index].id,
    method: draft.method,
    path: draft.path,
    ...(Object.keys(api).length ? { behaviour: api } : {}),
  };
  return validAdmissionData(node.props?.api, next) ? next : undefined;
}
