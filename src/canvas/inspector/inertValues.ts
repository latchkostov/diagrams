import { msg } from "../../i18n/core";
import type { SimRole } from "../../model/types";
import type { SimKey } from "../simFieldRules";

type InertWords = (values: { field: string; value: string }) => string;

/** Fields a role has no use for, with the sentence that says why a value there changes nothing. */
const INERT_BY_ROLE: Partial<Record<SimRole, Partial<Record<SimKey, InertWords>>>> = {
  gateway: { concurrency: msg("inspector.inertGateway") },
  sink: { latencyMs: msg("inspector.inertSink") },
};

/** The node's props that are set but can't change the run for its role, in a stable order. */
export function inertNodeProps(role: SimRole, props: Record<string, unknown>): { key: SimKey; words: InertWords }[] {
  return Object.entries(INERT_BY_ROLE[role] ?? {})
    .filter(([key]) => props[key] !== undefined)
    .map(([key, words]) => ({ key: key as SimKey, words }));
}

/** "8", "500 ms", or the JSON of anything else. */
export function formatInert(value: unknown, unit?: string): string {
  const text = typeof value === "number" || typeof value === "string" ? String(value) : JSON.stringify(value);
  return unit && typeof value === "number" ? `${text} ${unit}` : text;
}
