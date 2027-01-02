import { QUOTA_UNITS } from "./admission";
import type { JsonSchema } from "./jsonSchema";
import { checkJsonSchema } from "./jsonSchema";
import type { ApiBehaviour, ApiEndpoint } from "./admission";
import { id, quantity, time, quotaSchema } from "./quotaSchema";
import { requestRoutesSchema } from "./requestRouting";
export { quotaSchema };
export const allocationSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "maxInFlight"],
  properties: { id, maxInFlight: quantity },
};
export const apiSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    quotas: { type: "array", maxItems: 32, items: quotaSchema },
    maxInFlight: quantity,
    sharedConcurrency: id,
    latencyMs: time,
    errorRate: { type: "number", minimum: 0, maximum: 1 },
    costPerRequest: {
      type: "object",
      additionalProperties: false,
      properties: Object.fromEntries(
        QUOTA_UNITS.map((unit) => [unit, unit === "requests" ? { type: "number", minimum: 1, maximum: 1 } : quantity]),
      ),
    },
  },
};
export const MAX_ENDPOINTS = 500;
export const endpointsSchema: JsonSchema = {
  type: "array",
  maxItems: MAX_ENDPOINTS,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["id", "method", "path"],
    properties: {
      id,
      method: { enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE"] },
      path: { type: "string", minLength: 1, maxLength: 2000, pattern: "^/" },
      behaviour: apiSchema,
    },
  },
};
/** IDs, rather than entire endpoint records, identify a request target. */
export function checkEndpoints(value: unknown): void {
  checkJsonSchema(value, endpointsSchema);
  const endpoints = value as ApiEndpoint[];
  for (const endpoint of endpoints) if (endpoint.behaviour) checkApi(endpoint.behaviour);
  if (new Set(endpoints.map((endpoint) => endpoint.id)).size !== endpoints.length)
    throw new Error("endpoints: endpoint ids must be unique within a node.");
}
const retry: JsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["maxAttempts", "backoffMs", "strategy", "retryOn"],
  properties: {
    maxAttempts: { type: "integer", minimum: 1, maximum: 1000 },
    backoffMs: time,
    maxBackoffMs: time,
    budget: {
      type: "object",
      additionalProperties: false,
      required: ["percent"],
      properties: {
        percent: { type: "number", minimum: 1, maximum: 100 },
        minPerSec: { type: "number", minimum: 0, maximum: 10000 },
      },
    },
    strategy: { enum: ["fixed", "exponential"] },
    jitter: { type: "number", minimum: 0, maximum: 1 },
    retryOn: { type: "array", maxItems: 3, uniqueItems: true, items: { enum: ["throttled", "transient", "timeout"] } },
    idempotent: { type: "boolean" },
  },
};
export const callerSchema: JsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    onMiss: { anyOf: [id, { type: "null" }] },
    wait: { enum: ["blocking", "non-blocking"] },
    replyMs: time,
    deadlineMs: { anyOf: [time, { type: "null" }] },
    retry,
    breaker: {
      anyOf: [
        { type: "null" },
        {
          type: "object",
          additionalProperties: false,
          properties: {
            failurePercent: { type: "number", minimum: 1, maximum: 100 },
            slowCallMs: time,
            slowPercent: { type: "number", minimum: 1, maximum: 100 },
            windowMs: { enum: Array.from({ length: 60 }, (_, i) => (i + 1) * 1000) },
            minimumCalls: { type: "integer", minimum: 1, maximum: 1000000 },
            openMs: time,
            halfOpenCalls: { type: "integer", minimum: 1, maximum: 10000 },
          },
        },
      ],
    },
    fallback: {
      anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, properties: { latencyMs: time } }],
    },
    poolConnections: { type: "integer", minimum: 1, maximum: 10000 },
  },
};
export const planningSchema: JsonSchema = {
  type: "object",
  required: ["revision"],
  additionalProperties: false,
  properties: {
    revision: {
      enum: ["p1", "p2", "p3", "p3-a1", "p3-w1", "p3-w2", "p3-w3", "p4", "p4-w2", "p4-w3", "p4-w4", "p4-w5", "p4-w6"],
    },
    requestRoutes: requestRoutesSchema,
    sharedQuotas: { type: "array", maxItems: 128, items: quotaSchema },
    sharedAllocations: { type: "array", maxItems: 128, items: allocationSchema },
  },
};

/** Validate identities as well as the shape: differently configured duplicates are still duplicates. */
export function checkApi(value: unknown): void {
  checkJsonSchema(value, apiSchema);
  const quotas = (value as ApiBehaviour).quotas ?? [];
  if (new Set(quotas.map((quota) => quota.id)).size !== quotas.length)
    throw new Error("api.quotas: quota ids must be unique within each API scope.");
}

/** Shared by runtime resolution and native/agent import validation. */
export function validAdmissionData(api: unknown, endpoints: unknown): boolean {
  try {
    if (api !== undefined) checkApi(api);
    if (endpoints !== undefined) checkEndpoints(endpoints);
    return true;
  } catch {
    return false;
  }
}
