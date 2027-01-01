// The published contracts and the agent skill (docs/PARITY.md): the schemas the site serves (generated fresh, by
// fingerprint: the files themselves are committed and kept equal to the generator by publicSchemas.test.ts), the
// skill's generated data and references, and what the skill's scripts do on fixed inputs: validate, layout, share-link
// and export-html, run as an agent runs them. The skill is built fresh from its sources, as the site and the next
// release have it; the committed copy (skills/) may be older.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { DiagramFile } from "../../../src/model/types";
import { publicSchemaFiles } from "../../../src/ai/webmcp/publicSchemas";
import { allDiagrams, examples, resilienceShowcases } from "../lib/corpus";
import { expectGolden, expectGoldenText, ROOT } from "../lib/golden";
import { fingerprint } from "../lib/hash";
import { buildSkill, writeSkill } from "../../../scripts/skill-build";
import { stencilsDoc } from "../../../scripts/skill-gen";
import { normalizeScriptOutput } from "../lib/scriptOutput";

let SKILL: string;
beforeAll(async () => {
  SKILL = mkdtempSync(join(tmpdir(), "parity-fresh-skill-"));
  writeSkill(SKILL, await buildSkill(ROOT));
}, 120_000);
afterAll(() => rmSync(SKILL, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
// Frozen inputs for the existing aggregate outputs, independent of later showcase additions. Retired examples left
// the cohort with their files (docs/EXAMPLES.md); their A1 input lives on in the corpus as a1-image-workers.
const ORIGINAL_EXAMPLES = [
  "aks-app-config-key-vault",
  "aws-serverless-orders",
  "azure-service-bus-integration",
  "branch-to-datacentre",
  "cdc-analytics",
  "cqrs-event-sourcing",
  "event-driven-data-platform",
  "gcp-streaming-analytics",
  "kafka-order-pipeline",
  "nightly-batch-elt",
  "notification-fanout",
  "outbox-saga-checkout",
  "rag-assistant",
  "webhook-ingestion",
];
const originals = examples.filter((e) => ORIGINAL_EXAMPLES.includes(e.slug));
it("retains every original aggregate input", () => {
  expect(originals.map((e) => e.slug)).toEqual(ORIGINAL_EXAMPLES);
});
const exampleFile = (slug: string) =>
  slug === "black-friday-commerce-a1"
    ? join(ROOT, "tests/parity/fixtures/black-friday-commerce-a1.json")
    : slug === "slow-payment-provider"
      ? join(ROOT, "tests/parity/fixtures/slow-payment-provider-w1.json")
      : join(ROOT, "src/examples", `${slug === "w2-slow-payment-provider" ? "slow-payment-provider" : slug}.json`);
const diagramFile = (slug: string) =>
  slug === "w2-slow-payment-provider"
    ? exampleFile(slug)
    : slug.startsWith("corpus-")
      ? join(ROOT, "tests/parity/corpus", `${slug.slice("corpus-".length)}.diagram.json`)
      : exampleFile(slug);

/** Runs one of the skill's scripts; paths in its output are made relative to the repository. */
function script(name: string, args: string[], temporary?: string) {
  const r = spawnSync(process.execPath, [join(SKILL, "scripts", name), ...args], { cwd: ROOT, encoding: "utf8" });
  // The frozen cohort retains its original display path; W2 uses a new record.
  const clean = (s: string) =>
    normalizeScriptOutput(s, ROOT, temporary).replaceAll(
      "tests/parity/fixtures/slow-payment-provider-w1.json",
      "src/examples/slow-payment-provider.json",
    );
  return { status: r.status, stdout: clean(r.stdout), stderr: clean(r.stderr) };
}

it("public schemas", () => {
  const files = publicSchemaFiles();
  const extension = Object.fromEntries(
    Object.entries(files)
      .filter(([name]) => name.startsWith("diagram."))
      .map(([name, text]) => [name, fingerprint(text)]),
  );
  expectGolden("skill/corpus-hand-shaped-lines.public-schemas.json", extension);
  // The old schema fingerprint checks every pre-existing field. The full additive contract is pinned above.
  for (const name of ["diagram.v1.json", "diagram.v2.json"]) {
    const json = JSON.parse(files[name]) as { $defs: { Edge: { properties: Record<string, unknown> } } };
    delete json.$defs.Edge.properties.waypoints;
    files[name] = JSON.stringify(json, null, 2) + "\n";
  }
  expectGolden(
    "skill/public-schemas.json",
    Object.fromEntries(
      Object.entries(files).map(([name, text]) => {
        const json = JSON.parse(text) as { $defs?: object; properties?: object };
        return [
          name,
          {
            ...fingerprint(text),
            properties: Object.keys(json.properties ?? {}),
            defs: Object.keys(json.$defs ?? {}),
          },
        ];
      }),
    ),
  );
});

it("skill data and references", () => {
  const files = [
    "SKILL.md",
    "reference/format.md",
    "reference/outputs.md",
    "reference/simulation.md",
    "reference/stencils.md",
    "scripts/lib/spec.json",
  ];
  const currentFormat = readFileSync(join(SKILL, "reference/format.md"), "utf8").replace(/\r\n/g, "\n");
  const currentSpec = readFileSync(join(SKILL, "scripts/lib/spec.json"), "utf8");
  expectGolden("skill/corpus-hand-shaped-lines.files.json", {
    format: fingerprint(currentFormat),
    spec: fingerprint(currentSpec),
  });
  const legacySpec = JSON.parse(currentSpec) as Record<string, unknown>;
  delete legacySpec.edgeWaypoints;
  const legacyFormat = currentFormat.replace(
    /<!-- BEGIN edge-waypoints -->\n[\s\S]*?<!-- END edge-waypoints -->\n\n/,
    "",
  );
  expectGolden(
    "skill/files.json",
    Object.fromEntries(
      files.map((f) => [
        f,
        fingerprint(
          // Preserve the original cohort's generated output; also pin the full current reference below.
          f === "reference/format.md"
            ? legacyFormat
            : f === "scripts/lib/spec.json"
              ? JSON.stringify(legacySpec) + "\n"
              : f === "reference/stencils.md"
                ? stencilsDoc(originals)
                : readFileSync(join(SKILL, f), "utf8").replace(/\r\n/g, "\n"),
        ),
      ]),
    ),
  );
  expectGolden(
    "skill/current-stencils.json",
    fingerprint(readFileSync(join(SKILL, "reference/stencils.md"), "utf8").replace(/\r\n/g, "\n")),
  );
});

it("validate.mjs", () => {
  const r = script(
    "validate.mjs",
    // Keep the original public cohort's transcript stable. New inputs get individual goldens below.
    allDiagrams
      .filter(
        (d) =>
          d.slug !== "corpus-hand-shaped-lines" && (d.slug.startsWith("corpus-") || ORIGINAL_EXAMPLES.includes(d.slug)),
      )
      .map((d) => diagramFile(d.slug)),
  );
  expectGoldenText("skill/validate.txt", `exit ${r.status}\n${r.stdout}${r.stderr}`);
});

it("validate.mjs saved routes", () => {
  const r = script("validate.mjs", [diagramFile("corpus-hand-shaped-lines")]);
  expectGoldenText("skill/validate/corpus-hand-shaped-lines.txt", `exit ${r.status}\n${r.stdout}${r.stderr}`);
});

describe("validate.mjs added public examples", () => {
  for (const { slug } of [...examples, ...resilienceShowcases].filter((d) => !ORIGINAL_EXAMPLES.includes(d.slug)))
    it(slug, () => {
      const r = script("validate.mjs", [exampleFile(slug)]);
      expectGoldenText(`skill/validate/${slug}.txt`, `exit ${r.status}\n${r.stdout}${r.stderr}`);
    });
});

describe("layout.mjs, share-link.mjs and export-html.mjs", () => {
  for (const { slug } of [...examples, ...resilienceShowcases])
    it(slug, () => {
      const dir = mkdtempSync(join(tmpdir(), "parity-skill-"));
      try {
        const laid = script("layout.mjs", [exampleFile(slug), "--force", "--out", join(dir, "laid.json")], dir);
        const layout = JSON.parse(readFileSync(join(dir, "laid.json"), "utf8")) as DiagramFile;
        const link = script("share-link.mjs", [exampleFile(slug)]);
        // The link's bytes depend on zlib's version; what it decodes to doesn't.
        const fragment = /#d=([A-Za-z0-9_-]+)/.exec(link.stdout)?.[1] ?? "";
        const decoded = inflateRawSync(Buffer.from(fragment, "base64url")).toString("utf8");
        const out = join(dir, "export.html");
        const html = script(
          "export-html.mjs",
          [exampleFile(slug), "--exported-on", "2026-01-01", "--theme", "dark", "--out", out],
          dir,
        );
        const file = readFileSync(out, "utf8");
        const payloadText = /<script type="application\/json" id="diagram">([\s\S]*?)<\/script>/.exec(file)?.[1] ?? "";
        const payload = JSON.parse(payloadText) as { icons: Record<string, string> };
        expectGolden(`skill/scripts/${slug}.json`, {
          layout: {
            status: laid.status,
            stdout: laid.stdout,
            nodes: Object.fromEntries(layout.nodes.map((n) => [n.id, [n.x, n.y]])),
            groups: Object.fromEntries((layout.groups ?? []).map((g) => [g.id, [g.x, g.y, g.width, g.height]])),
          },
          shareLink: {
            status: link.status,
            prefix: link.stdout.slice(0, link.stdout.indexOf("#d=") + 3),
            decoded: fingerprint(decoded),
            sameAsFile: decoded === JSON.stringify(JSON.parse(readFileSync(exampleFile(slug), "utf8"))),
            warned: link.stderr.includes("warning"),
          },
          exportHtml: {
            status: html.status,
            // The size includes the viewer template, which changes with the app.
            stdout: html.stdout.replace(/\d[\d,.]* [kMG]?B\b/, "<size>"),
            stderr: html.stderr,
            payload: {
              ...payload,
              icons: Object.fromEntries(Object.entries(payload.icons).map(([k, v]) => [k, fingerprint(v)])),
            },
          },
        });
      } finally {
        rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      }
    });
});

it("usage lines", () => {
  expectGolden("skill/usage.json", {
    validate: script("validate.mjs", []).stderr,
    layout: script("layout.mjs", []).stderr,
    shareLink: script("share-link.mjs", []).stderr,
    exportHtml: script("export-html.mjs", []).stderr,
  });
});
