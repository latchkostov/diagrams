import { describe, expect, it } from "vitest";
import { planningSchema } from "../model/admissionSchema";
import type { JsonSchema } from "../model/jsonSchema";
import { pricesSchema } from "../model/prices";
import { edgeProperties, nodeProperties } from "../model/simProps";
import { METRIC_FIELDS } from "../model/types";
import { DIAGRAM_SETTINGS, EDGE_SETTINGS, NODE_SETTINGS, type Words } from "./settingWords";
import { SIMULATION_FIELDS } from "./simulationWords";

/** Every setting a schema allows, as the paths of the words' tables. A path with a `value` covers all below it. */
function missing(schema: JsonSchema, words: Record<string, Words>): string[] {
  const out = new Set<string>();
  const walk = (s: JsonSchema, path: string) => {
    if (words[path]?.value) return;
    const variants = [...((s.anyOf ?? []) as JsonSchema[]), ...((s.oneOf ?? []) as JsonSchema[])];
    const properties = Object.entries((s.properties ?? {}) as Record<string, JsonSchema>);
    const record = typeof s.additionalProperties === "object" ? (s.additionalProperties as JsonSchema) : undefined;
    for (const v of variants) walk(v, path);
    for (const [key, v] of properties) {
      const own = path ? `${path}.${key}` : key;
      // What tells a list's items apart is their name, not a setting.
      if (path.endsWith("[]") && words[path.slice(0, -2)]?.id === key) continue;
      walk(v, !words[own] && words[`${path}.*`] ? `${path}.*` : own);
    }
    if (s.items) walk(s.items as JsonSchema, `${path}[]`);
    if (record) walk(record, `${path}.*`);
    const nothing = s.type === "null" || (s.type === "object" && !properties.length && !record);
    if (!variants.length && !properties.length && !s.items && !record && !nothing) out.add(path);
  };
  walk(schema, "");
  return [...out];
}

describe("words for every setting", () => {
  it("names each setting of a component, a connection and the diagram", () => {
    expect(missing({ properties: nodeProperties }, NODE_SETTINGS)).toEqual([]);
    expect(missing({ properties: edgeProperties }, EDGE_SETTINGS)).toEqual([]);
    expect(missing({ properties: { planning: planningSchema, prices: pricesSchema } }, DIAGRAM_SETTINGS)).toEqual([]);
  });

  it("notices a setting without words", () => {
    const { ratePerSec: _rate, ...rest } = NODE_SETTINGS;
    expect(missing({ properties: nodeProperties }, rest)).toEqual(["ratePerSec"]);
  });

  it("words every metric an expectation can measure", () => {
    const words = SIMULATION_FIELDS["expectations[].metric.field"].value!;
    for (const field of METRIC_FIELDS) {
      const said = words(field, {} as never);
      expect(said, field).toBeTruthy();
    }
  });
});
