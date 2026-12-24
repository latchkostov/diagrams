import { describe, expect, it } from "vitest";
import en from "../i18n/en";
import { catalogBucket } from "../../scripts/i18n-plugin";
import { FALLBACK_STENCIL, getStencil, stencils } from "./registry";
import { hasStencilEducation, STENCIL_EDUCATION_IDS } from "./educationIds";
import { STENCIL_EDUCATION, stencilEducation, stencilEducationSummary } from "./education";
import { baseStencilId, VENDOR_PARENTS } from "./vendorParents";

describe("stencil education (P8 first ten)", () => {
  const registryIds = new Set(stencils.map((s) => s.id));

  it("defines exactly the ten base stencils and every id exists in the registry", () => {
    expect(STENCIL_EDUCATION_IDS).toHaveLength(10);
    expect(Object.keys(STENCIL_EDUCATION)).toEqual([...STENCIL_EDUCATION_IDS]);
    for (const id of STENCIL_EDUCATION_IDS) {
      expect(registryIds.has(id), `missing from registry: ${id}`).toBe(true);
      expect(getStencil(id)).not.toBe(FALLBACK_STENCIL);
      expect(baseStencilId(id), `${id} should be a base stencil id`).toBe(id);
    }
  });

  it("maps every entry key to an existing non-empty English message in the stencils bucket", () => {
    expect(catalogBucket("inspector.about")).toBe("core");
    for (const heading of [
      "stencil.education.doesHeading",
      "stencil.education.limitsHeading",
      "stencil.education.fixHeading",
    ] as const) {
      expect(en[heading].trim().length, heading).toBeGreaterThan(0);
      expect(catalogBucket(heading), heading).toBe("stencils");
    }

    for (const [id, entry] of Object.entries(STENCIL_EDUCATION)) {
      for (const [field, key, getter] of [
        ["does", entry.doesKey, entry.does],
        ["limits", entry.limitsKey, entry.limits],
        ["fix", entry.fixKey, entry.fix],
      ] as const) {
        expect(Object.hasOwn(en, key), `${id}.${field} missing in en.ts: ${key}`).toBe(true);
        expect(en[key].trim().length, `${id}.${field} empty in en.ts`).toBeGreaterThan(0);
        expect(getter(), `${id}.${field} getter`).toBe(en[key]);
        expect(catalogBucket(key), `${id}.${field} bucket`).toBe("stencils");
      }
    }
  });

  it("falls back to the base stencil entry for vendor stencils that inherit from a covered base", () => {
    const inherited = Object.entries(VENDOR_PARENTS).filter(([, parent]) => hasStencilEducation(parent));
    expect(inherited.length).toBeGreaterThan(0);
    for (const [vendorId, parentId] of inherited) {
      expect(hasStencilEducation(vendorId), vendorId).toBe(true);
      expect(stencilEducation(vendorId), vendorId).toBe(stencilEducation(parentId));
      const stencil = getStencil(vendorId);
      expect(stencilEducationSummary(stencil, (s) => s.description)).toBe(stencilEducation(parentId)!.does());
    }
  });

  it("returns undefined and uses the fallback description for uncovered stencils", () => {
    expect(hasStencilEducation("vault")).toBe(false);
    expect(stencilEducation("vault")).toBeUndefined();
    const vault = getStencil("vault");
    expect(stencilEducationSummary(vault, (s) => s.description)).toBe(vault.description);
  });
});
