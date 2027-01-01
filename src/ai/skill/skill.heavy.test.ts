import { planningP2Fixture } from "../../lab/planningP2Fixture";
// The agent skill, built fresh from its sources (src/ai/skill/files/ and the app) into a folder of its own, as the site
// and the next release have it: its scripts agree with the app (layout, share-link encoding, what the app will open,
// the HTML export's injection), its viewer is self-consistent, and validate.mjs explains what's wrong. The committed
// copy (skills/livediagrams-full/) may be older; it is checked on its own: packaging.test.ts (one whole release) and "the committed" below (it works).
import { assembleViewer, readViewer, readIcons } from "./files/scripts/lib/viewer.mjs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { constants, deflateRawSync, inflateRawSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { publicExamples, specJson } from "../../../scripts/skill-gen";
import { buildRelease, buildSkill, writeSkill } from "../../../scripts/skill-build";
import { packageProblems } from "../../../scripts/skill-package";
import { isGeneratedSkillFile, RELEASE_RECORD, skillSource } from "../../../scripts/sync-lib";
import { readSkill, withFresh, zipSkill } from "../../../scripts/skill-assets";
import generated from "../../../scripts/generated-files.json";
import { selfHostSamples } from "../../../scripts/self-host-headers";
import { hostingTemplates } from "../../../scripts/self-host-templates";
import {
  applyRelease,
  FILE_LIMIT,
  iconMap,
  REGION_FILES,
  RELEASED,
  releasedFiles,
  SKILL_DIR,
  SKILL_SOURCE,
  type ReleaseFile,
  type ReleaseFs,
} from "../../../scripts/skill-viewer";
import { buildViewer, buildViewerTemplate } from "../../../scripts/interactive-viewer";
import {
  buildPayload,
  exportHtml,
  FALLBACK_ICON,
  htmlFileName,
  LOCKED_TITLE,
  PAYLOAD_BLOCK,
  templateStencilIcons,
  type ExportInput,
} from "../../export/inject";
import { unlockPayloadText } from "../../export/lock";
import { decodeShare, encodeShare, sharePayloadFromInput } from "../../interop/share";
import { parseNative } from "../../interop/native";
import { layoutDiagram } from "./layout";
import { directoryProblems } from "./directoryLimits";

const root = process.cwd();
let tmp: string;
/** The fresh skill folder, and its viewer and icons. */
let skill: string;
let freshTemplate: string;
let freshIcons: Record<string, string>;
beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), "livediagrams-skill-"));
  skill = path.join(tmp, "skill");
  writeSkill(skill, await buildSkill(root));
  ({ template: freshTemplate, icons: freshIcons } = viewerOf(skill));
}, 120_000);
afterAll(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
const examples = publicExamples(root);
let n = 0;

function run(script: string, ...args: string[]) {
  return runWith({}, script, ...args);
}
/** `run` with extra environment variables (and none of the shell's LIVEDIAGRAMS_HTML_PASSWORD). */
function runWith(env: Record<string, string>, script: string, ...args: string[]) {
  const base = { ...process.env };
  delete base.LIVEDIAGRAMS_HTML_PASSWORD;
  const r = spawnSync(process.execPath, [path.join(skill, "scripts", script), ...args], {
    encoding: "utf8",
    env: { ...base, ...env },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function write(value: unknown): string {
  const file = path.join(tmp, `d${++n}.diagram.json`);
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  return file;
}
const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));

/** Complete diagrams shown in the skill's docs (read from the sources, while tests are collected; as an agent writes them: without coordinates). */
function docExamples(): { name: string; diagram: Record<string, unknown> }[] {
  return ["SKILL.md", "reference/format.md"].flatMap((doc) =>
    [...readFileSync(path.join(root, SKILL_SOURCE, doc), "utf8").matchAll(/```json\n([\s\S]*?)```/g)]
      .map((m) => m[1])
      .filter((text) => /"format": "diagrams\/v[12]"/.test(text))
      .map((text) => ({ name: doc, diagram: JSON.parse(text) })),
  );
}

/** Strips what layout.mjs fills in. */
function unplaced(d: object): Record<string, unknown> {
  const c = structuredClone(d) as Record<string, unknown> & {
    nodes: Record<string, unknown>[];
    groups?: Record<string, unknown>[];
  };
  return {
    ...c,
    nodes: c.nodes.map(({ x: _x, y: _y, ...node }) => node),
    ...(c.groups ? { groups: c.groups.map(({ x: _x, y: _y, width: _w, height: _h, ...g }) => g) } : {}),
  };
}

describe("generated skill files", () => {
  it("spec.json keeps machine-read data compact and parses back to the same data", () => {
    const value = {
      plain: ["a", 1, true, null, "comma, and ]bracket"],
      nested: [["x"], { k: ["y", "z"] }],
      empty: [],
      quoted: ['"[\n"', "{", "a,\n b"],
    };
    const text = specJson(value);
    expect(JSON.parse(text)).toEqual(value);
    expect(text).toBe(JSON.stringify(value) + "\n");
    const spec = readFileSync(path.join(skill, "scripts/lib/spec.json"), "utf8");
    expect(specJson(JSON.parse(spec))).toBe(spec);
  });

  it("sync regenerates every committed output but the skill, which only a release writes", () => {
    const all = [
      ...Object.keys({ ...selfHostSamples(), ...hostingTemplates() }).map((name) => `deploy/self-host/${name}`),
      "vercel.json",
    ];
    expect([...generated.files].sort()).toEqual(all.sort());
    const attributes = readFileSync(path.join(root, ".gitattributes"), "utf8");
    for (const name of [...all, "skills/**"]) expect(attributes, name).toContain(`${name} linguist-generated=true`);
  });

  it("fits the plugin directory's limits: at most 512 files of at most 262144 bytes, without long encoded text", () => {
    expect(directoryProblems(skill)).toEqual([]);
  });

  it("the sources hold no generated file, and leave every generated region empty for the build", () => {
    const source = readSkill(path.join(root, SKILL_SOURCE));
    const built = new Map(readSkill(skill).map((f) => [f.name, f.data.toString("utf8")]));
    for (const name of [
      "reference/stencils.md",
      "scripts/lib/app.mjs",
      "scripts/lib/inject.mjs",
      "scripts/lib/spec.json",
      "scripts/lib/viewer.json",
      RELEASED.template,
      RELEASED.icons,
    ]) {
      expect(source.map((f) => f.name)).not.toContain(name);
      expect(built.has(name), name).toBe(true);
    }
    for (const { name, data } of source) {
      const text = data.toString("utf8");
      const regions = [...text.matchAll(/<!-- BEGIN GENERATED ([\w-]+) -->\n([\s\S]*?)<!-- END GENERATED \1 -->/g)];
      expect(regions.length > 0, name).toBe(REGION_FILES.includes(name));
      for (const [, region, content] of regions) {
        expect(content, `${name} ${region}: written by the build, not by hand`).toBe("\n");
        expect(built.get(name), name).toMatch(new RegExp(`BEGIN GENERATED ${region} -->\n\n- `));
      }
      if (!regions.length) expect(built.get(name), name).toBe(text);
    }
  });

  it("SKILL.md has the frontmatter Agent Skills require, and every relative link resolves", () => {
    const text = readFileSync(path.join(skill, "SKILL.md"), "utf8");
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text.replace(/\r\n/g, "\n"))?.[1] ?? "";
    const field = (k: string) => new RegExp(`^${k}: (.+)$`, "m").exec(front)?.[1] ?? "";
    expect(field("name")).toBe("livediagrams");
    expect(field("name")).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(field("description").length).toBeGreaterThan(50);
    expect(field("description").length).toBeLessThanOrEqual(1024);
    for (const doc of [
      "SKILL.md",
      "reference/format.md",
      "reference/outputs.md",
      "reference/simulation.md",
      "reference/stencils.md",
    ]) {
      const body = readFileSync(path.join(skill, doc), "utf8");
      for (const [, href] of body.matchAll(/\]\(([^)#:]+)(?:#[^)]*)?\)/g))
        expect(existsSync(path.join(skill, path.dirname(doc), href)), `${doc} -> ${href}`).toBe(true);
    }
  });
});

describe("layout.mjs", () => {
  it.each(["force", "missing coordinates", "already placed"])(
    "resets bends only for full layout while preserving sides and authored fields (%s)",
    (trigger) => {
      const edge = {
        id: "e",
        from: "a",
        to: "b",
        kind: "sync",
        label: "Orders",
        fromSide: "bottom",
        toSide: "top",
        waypoints: [{ x: 200, y: 300 }],
        props: { latencyMs: 25 },
        custom: { keep: "authored metadata" },
      };
      const input = {
        format: "diagrams/v1",
        title: "Shaped route",
        nodes: [
          { id: "a", stencil: "generic.service", label: "API", x: 900, y: 800 },
          { id: "b", stencil: "generic.service", label: "Worker", x: 1200, y: 800 },
        ].map((n) => (trigger === "missing coordinates" && n.id === "b" ? { ...n, x: undefined } : n)),
        edges: [edge, { id: "automatic", from: "b", to: "a" }],
      };
      const before = structuredClone(input);
      const file = write(input);
      const r = run("layout.mjs", file, ...(trigger === "force" ? ["--force"] : []));
      expect(r.code, r.err).toBe(0);
      const out = read(file);
      const { waypoints: _waypoints, ...reset } = edge;
      expect(out.edges).toEqual([trigger === "already placed" ? edge : reset, input.edges[1]]);
      if (trigger === "already placed") expect(out).toEqual(input);
      else expect(out.nodes).not.toEqual(input.nodes);
      expect(input).toEqual(before);
    },
  );

  it.each(examples.map((e) => [e.slug, e.diagram] as const))("lays out %s like the app", (_slug, diagram) => {
    const file = write(unplaced(diagram));
    const r = run("layout.mjs", file);
    expect(r.code, r.err).toBe(0);
    const out = read(file);
    const direct = layoutDiagram(unplaced(diagram));
    expect(direct.ok).toBe(true);
    expect(out).toEqual(JSON.parse(JSON.stringify(direct.ok && direct.diagram)));
    expect(parseNative(JSON.stringify(out)).ok).toBe(true);
    expect(run("validate.mjs", file).code).toBe(0);
  });

  it("keeps boundary membership as written and leaves placed diagrams alone", () => {
    const [{ diagram }] = docExamples().filter((e) => e.name === "reference/format.md");
    const file = write(diagram);
    expect(run("layout.mjs", file).code).toBe(0);
    const placed = read(file);
    expect(placed.nodes.find((x: { id: string }) => x.id === "web").group).toBeUndefined();
    const aks = placed.groups[0];
    for (const node of placed.nodes.filter((x: { group?: string }) => x.group === "aks")) {
      expect(node.x).toBeGreaterThanOrEqual(aks.x);
      expect(node.y + 72).toBeLessThanOrEqual(aks.y + aks.height);
    }
    const again = run("layout.mjs", file);
    expect(again.out).toMatch(/nothing to lay out/);
    expect(read(file)).toEqual(placed);
  });
});

describe("validate.mjs", () => {
  it.each([
    { deadlineMs: -1 },
    { poolConnections: 0 },
    { retry: { maxAttempts: 0, backoffMs: 1, strategy: "fixed", retryOn: ["throttled"] } },
    { retry: { maxAttempts: 2, backoffMs: 1, strategy: "bogus", retryOn: ["throttled"] } },
    { retry: { maxAttempts: 2, backoffMs: 1, strategy: "fixed", retryOn: ["bogus"] } },
  ])("native import rejects malformed caller policies (%j)", (caller) => {
    const d = {
      format: "diagrams/v2",
      planning: { revision: "p3" },
      title: "Caller",
      nodes: [
        { id: "a", stencil: "client.user", label: "Calls", x: 0, y: 0 },
        { id: "b", stencil: "generic.external-api", label: "API", x: 300, y: 0 },
      ],
      edges: [{ id: "call", from: "a", to: "b", kind: "sync", props: { caller } }],
    };
    expect(parseNative(JSON.stringify(d))).toMatchObject({ ok: false, error: expect.stringContaining("caller") });
    const r = run("validate.mjs", write(d));
    expect(r.code, r.out).toBe(1);
    expect(r.out).toContain("caller");
  });
  it("valid caller policies round-trip through native and generated skill validation", () => {
    const d = {
      format: "diagrams/v2",
      planning: { revision: "p3" },
      title: "Caller",
      nodes: [
        { id: "a", stencil: "client.user", label: "Calls", x: 0, y: 0 },
        { id: "b", stencil: "generic.external-api", label: "API", x: 300, y: 0 },
      ],
      edges: [
        {
          id: "call",
          from: "a",
          to: "b",
          kind: "sync",
          props: {
            caller: {
              deadlineMs: 0,
              poolConnections: 2,
              retry: {
                maxAttempts: 2,
                backoffMs: 0,
                strategy: "exponential",
                retryOn: ["throttled", "transient", "timeout"],
                jitter: 0.5,
                idempotent: true,
              },
            },
          },
        },
      ],
    };
    const parsed = parseNative(JSON.stringify(d));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.diagram.edges[0].props?.caller).toEqual(d.edges[0].props.caller);
    const r = run("validate.mjs", write(d));
    expect(r.code, r.out).toBe(0);
  });
  it("accepts every public example", () => {
    const r = run("validate.mjs", ...examples.map((e) => path.join(root, "src", "examples", `${e.slug}.json`)));
    expect(r.out).not.toMatch(/error:/);
    expect(r.code, r.out).toBe(0);
  });

  it("accepts the examples in the skill's docs once they're laid out, and the app opens them", () => {
    const docs = docExamples();
    expect(docs.length).toBeGreaterThanOrEqual(2);
    for (const { name, diagram } of docs) {
      const file = write(diagram);
      expect(run("validate.mjs", file).out, name).toMatch(/no x and y.*layout\.mjs/);
      expect(run("layout.mjs", file).code).toBe(0);
      const r = run("validate.mjs", file);
      expect(r.code, `${name}: ${r.out}`).toBe(0);
      expect(r.out, name).not.toMatch(/warning:/);
      const app = parseNative(readFileSync(file, "utf8"));
      expect(app.ok && app.warnings, name).toEqual([]);
    }
  });

  const base = {
    format: "diagrams/v1",
    title: "Fixture",
    groups: [{ id: "vpc", label: "VPC", x: 0, y: 0, width: 800, height: 300 }],
    nodes: [
      { id: "api", stencil: "service.node", label: "API", x: 40, y: 100, group: "vpc" },
      { id: "topic", stencil: "kafka.topic", label: "Kafka", x: 400, y: 100, group: "vpc" },
      { id: "worker", stencil: "service.go", label: "Worker", x: 760, y: 100 },
    ],
    edges: [
      { id: "e1", from: "api", to: "topic", kind: "async" },
      { id: "e2", from: "topic", to: "worker", kind: "async" },
    ],
  };
  type Fixture = typeof base & Record<string, unknown>;
  const broken: [string, (d: Fixture) => unknown, RegExp][] = [
    ["invalid JSON", () => '{ "format": "diagrams/v1", ', /isn't valid JSON/],
    ["the wrong format", (d) => ({ ...d, format: "drawio" }), /"format" must be "diagrams\/v1", not "drawio"/],
    ["no title", (d) => ({ ...d, title: "" }), /Add a "title"/],
    ["no edges list", ({ edges: _, ...d }) => d, /"edges" must be a list/],
    [
      "a collapsed that isn't true",
      (d) => ({ ...d, groups: [{ ...d.groups[0], collapsed: "yes" }] }),
      /groups\[0\] "vpc": "collapsed" must be true \(it opens as one card\), or leave it out\./,
    ],
    [
      "a collapsed that's false: expanded is what no field says",
      (d) => ({ ...d, groups: [{ ...d.groups[0], collapsed: false }] }),
      /groups\[0\] "vpc": "collapsed" must be true/,
    ],
    ["a private that isn't true", (d) => ({ ...d, private: "yes" }), /"private" must be true/],
    [
      "an unknown stencil",
      (d) => ({ ...d, nodes: [{ ...d.nodes[0], stencil: "kafka-topic" }, ...d.nodes.slice(1)] }),
      /nodes\[0\] "api": unknown stencil "kafka-topic"\. Did you mean kafka\.topic \(Kafka Topic\)/,
    ],
    [
      "a duplicate node id",
      (d) => ({ ...d, nodes: [...d.nodes, { ...d.nodes[2], x: 900 }] }),
      /nodes\[3\] "worker": the id "worker" is already used by node "worker"/,
    ],
    [
      "an edge to a missing node",
      (d) => ({ ...d, edges: [...d.edges, { id: "e3", from: "worker", to: "db", kind: "sync" }] }),
      /edges\[2\] "e3": "to" is "db", which isn't a node id/,
    ],
    [
      "a duplicate edge id",
      (d) => ({ ...d, edges: [...d.edges, { id: "e1", from: "worker", to: "api" }] }),
      /edges\[2\] "e1": another edge already has the id "e1"/,
    ],
    [
      "a node without coordinates",
      (d) => ({ ...d, nodes: [{ id: "api", stencil: "service.node", label: "API" }, ...d.nodes.slice(1)] }),
      /1 of 3 nodes have no x and y\. Run: node scripts\/layout\.mjs/,
    ],
    [
      "an unknown edge kind",
      (d) => ({ ...d, edges: [{ ...d.edges[0], kind: "message" }, d.edges[1]] }),
      /edges\[0\] "e1": "kind" must be "async", "sync"/,
    ],
    [
      "a missing boundary",
      (d) => ({ ...d, nodes: [{ ...d.nodes[0], group: "vnet" }, ...d.nodes.slice(1)] }),
      /"group" is "vnet", but there's no boundary with that id/,
    ],
    [
      "an out-of-range property",
      (d) => ({ ...d, nodes: [{ ...d.nodes[0], props: { failureRate: 2 } }, ...d.nodes.slice(1)] }),
      /nodes\[0\] "api": props\.failureRate must be at most 1/,
    ],
    [
      "a simulation naming a missing node",
      (d) => ({
        ...d,
        simulations: [
          {
            id: "s",
            title: "Storm",
            traffic: [{ id: "t", node: "checkout", shape: { kind: "burst", count: 10 } }],
          },
        ],
      }),
      /simulations\[0\] "Storm": traffic\[0\]\.node refers to "checkout", which isn't a node id/,
    ],
    [
      "a simulation with an unknown traffic shape",
      (d) => ({
        ...d,
        simulations: [{ id: "s", title: "Storm", traffic: [{ id: "t", node: "api", shape: { kind: "wave" } }] }],
      }),
      /simulations\[0\] "Storm": every traffic entry needs a shape \(burst, constant, ramp or spike\)\. The app would drop/,
    ],
  ];

  it("accepts the valid fixture", () => {
    const r = run("validate.mjs", write(base));
    expect(r.code, r.out).toBe(0);
    expect(r.out).toMatch(/^VALID .*: 3 nodes, 2 edges, 1 boundary/);
  });

  it.each(
    [
      "Sent",
      { Send: "Sent" },
      [{ receives: "Send", sends: "Sent" }],
      [{ id: "kept", receives: "Send", sends: "Sent" }],
    ].map((emits) => ({ emits })),
  )("accepts every authored rule form without repairs: %j", ({ emits }) => {
    const diagram = { ...base, nodes: [{ ...base.nodes[0], props: { emits } }, ...base.nodes.slice(1)] };
    const result = run("validate.mjs", write(diagram));
    expect(result.code, result.out).toBe(0);
  });

  it.each(
    [[{ id: 4, receives: "Send", sends: "Sent" }], [{ receives: "Send", sends: 4 }], [{ receives: "Send" }]].map(
      (emits) => ({ emits }),
    ),
  )("refuses malformed message rules: %j", ({ emits }) => {
    const diagram = { ...base, nodes: [{ ...base.nodes[0], props: { emits } }, ...base.nodes.slice(1)] };
    const result = run("validate.mjs", write(diagram));
    expect(result.code, result.out).toBe(1);
  });

  it.each(["#abc", "#abcd", "#fff0", "#abcdef", "#abcdef00", "#11223344", "white", "blue"])(
    "accepts canvas and annotation colours without repairs or unknown-field warnings: %s",
    (color) => {
      const r = run(
        "validate.mjs",
        write({
          ...base,
          color,
          annotations: [{ id: "note", kind: "note", text: "Note", x: 0, y: 400, width: 240, height: 160, color }],
        }),
      );
      expect(r.code, r.out + r.err).toBe(0);
      expect(r.out).not.toMatch(/warning:/);
    },
  );

  it.each(["#12345", "rgb(1,2,3)", { toString: null }])(
    "rejects invalid canvas and annotation colours: %j",
    (color) => {
      const r = run(
        "validate.mjs",
        write({
          ...base,
          color,
          annotations: [{ id: "note", kind: "note", text: "Note", x: 0, y: 400, width: 240, height: 160, color }],
        }),
      );
      expect(r.code, r.err).toBe(1);
      expect(r.out).toMatch(/"color" must be a palette colour or a hex colour/);
      expect(r.out).toMatch(/annotations\[0\] "note": "color"/);
    },
  );

  it("lays out, validates and opens a boundary that's collapsed", () => {
    const { nodes, groups } = base;
    const file = write({
      ...base,
      nodes: nodes.map(({ x: _x, y: _y, ...n }) => n),
      groups: [{ id: groups[0].id, label: groups[0].label, collapsed: true }],
    });
    expect(run("layout.mjs", file).code).toBe(0);
    const r = run("validate.mjs", file);
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toMatch(/collapsed/);
    const app = parseNative(readFileSync(file, "utf8"));
    expect(app.ok && app.diagram.groups?.[0].collapsed).toBe(true);
  });

  it.each(broken)("rejects %s with a useful message", (_name, breakIt, message) => {
    const r = run("validate.mjs", write(breakIt(structuredClone(base) as Fixture) as object));
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^INVALID /);
    expect(r.out).toMatch(message);
  });

  it("warns about things that work but read badly", () => {
    const d = structuredClone(base) as Fixture;
    d.nodes[2].label = "Worker that handles every single order event";
    d.edges.pop();
    const r = run("validate.mjs", write(d));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/warning: nodes\[2\] "worker": the label is \d+ characters/);
    expect(r.out).toMatch(/warning: Node "topic" \(topic\) has no consumer/);
  });

  const sim = (
    extra: Record<string, unknown> = {},
    traffic: unknown = [{ id: "t", node: "api", shape: { kind: "constant", ratePerSec: 10, durationMs: 5000 } }],
  ) => ({ id: "s", title: "Run", traffic, ...extra });
  const note = { id: "n1", kind: "note", text: "Retries", x: 0, y: 400, width: 240, height: 160 };
  const discarded: [string, (d: Fixture) => unknown, RegExp][] = [
    ["a non-numeric seed", (d) => ({ ...d, simulations: [sim({ seed: "oops" })] }), /seed or durationMs is invalid/],
    [
      "a negative capacity multiplier",
      (d) => ({ ...d, simulations: [sim({ multipliers: { capacity: -1 } })] }),
      /multipliers must be bounded/,
    ],
    [
      "a capacity multiplier over 100",
      (d) => ({ ...d, simulations: [sim({ multipliers: { capacity: 101 } })] }),
      /multipliers must be bounded/,
    ],
    ["a setup status list", (d) => ({ ...d, simulations: [sim({ setup: { status: [] } })] }), /setup status must map/],
    [
      "a numeric message type",
      (d) => ({
        ...d,
        simulations: [sim({}, [{ id: "t", node: "api", messageType: 7, shape: { kind: "burst", count: 5 } }])],
      }),
      /every traffic entry needs string id, node, label and messageType/,
    ],
    [
      "more traffic profiles than the document allows",
      (d) => ({
        ...d,
        simulations: [
          sim(
            {},
            Array.from({ length: 2001 }, (_, i) => ({ id: `t${i}`, node: "api", shape: { kind: "burst", count: 0 } })),
          ),
        ],
      }),
      /The app would refuse this file: The simulations exceed the document's traffic/,
    ],
    [
      "a note with a negative width",
      (d) => ({ ...d, annotations: [{ ...note, width: -1 }] }),
      /annotations\[0\] "n1": its size must be between 1 and 20000 pixels\. The app would drop it/,
    ],
    [
      "a note outside the coordinate budget",
      (d) => ({ ...d, annotations: [{ ...note, x: 2_000_000 }] }),
      /annotations\[0\] "n1": it's outside the coordinate budget\. The app would drop it/,
    ],
    [
      "an edge to a shape with an invalid size",
      (d) => ({
        ...d,
        annotations: [{ id: "box", kind: "shape", text: "Legacy", x: 0, y: 400, width: 0, height: 80 }],
        edges: [...d.edges, { id: "e3", from: "worker", to: "box", kind: "sync" }],
      }),
      /annotations\[0\] "box": its size must be between 1.*\n.*edges\[2\] "e3": "to" is annotation "box"/,
    ],
    [
      "a shape outline on a note",
      (d) => ({ ...d, annotations: [{ ...note, shape: "ellipse" }] }),
      /only a "shape" annotation takes "shape"/,
    ],
  ];

  it.each(discarded)("rejects %s, which the app would discard", (_name, breakIt, message) => {
    const d = breakIt(structuredClone(base) as Fixture) as object;
    // The app really would lose something: it refuses the file, warns, or opens something else.
    const app = parseNative(JSON.stringify(d));
    expect(app.ok && !app.warnings.length && JSON.stringify(app.diagram) === JSON.stringify(d)).toBe(false);
    const file = write(d);
    const r = run("validate.mjs", file);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(message);
    const link = run("share-link.mjs", file);
    expect(link.code).toBe(1);
    expect(link.out).toBe("");
  });

  const malformed: [string, unknown][] = [
    ["traffic: [null]", sim({}, [null])],
    ["traffic: {}", sim({}, {})],
    ["timeline: {}", sim({ timeline: {} })],
    ["ramp stages: {}", sim({}, [{ id: "t", node: "api", shape: { kind: "ramp", stages: {} } }])],
    ["a null simulation", null],
  ];

  it.each(malformed)("reports %s without throwing, and checks the next file", (_name, simulation) => {
    const bad = write({ ...structuredClone(base), simulations: [simulation] });
    const good = write(base);
    const r = run("validate.mjs", bad, good);
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/^INVALID .*\n {2}error: simulations\[0\].*The app would drop this simulation/);
    expect(r.out).toMatch(/\nVALID .*: 3 nodes/);
    expect(r.out + r.err).not.toMatch(/TypeError|checker failed|at .*\.mjs:\d+/);
  });

  it("warns when a traffic multiplier makes live view animate too many dots", () => {
    const d = { ...structuredClone(base), simulations: [sim({ scale: 1, multipliers: { traffic: 100 } })] };
    const r = run("validate.mjs", write(d));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(
      /warning: simulations\[0\] "Run": at "scale": 1 with a traffic multiplier of 100.*"scale": 20/,
    );
  });
});

describe("layout.mjs with unusual input", () => {
  it.each([
    ["an unknown direction", { direction: "left-to-right" }],
    ["a null boundary", { groups: [null] }],
    ["a numeric edge label", { edges: [{ id: "e1", from: "a", to: "b", label: 42 }] }],
  ])("lays out a file with %s without crashing, and leaves the problem for validate.mjs", (_name, extra) => {
    const d = {
      format: "diagrams/v1",
      title: "Odd",
      nodes: [
        { id: "a", stencil: "service.node", label: "A" },
        { id: "b", stencil: "postgres", label: "B" },
      ],
      edges: [{ id: "e1", from: "a", to: "b", kind: "sync" }],
      ...extra,
    };
    const file = write(d);
    const r = run("layout.mjs", file);
    expect(r.code, r.err).toBe(0);
    expect(r.err).not.toMatch(/TypeError/);
    const out = read(file);
    for (const [key, value] of Object.entries(extra)) expect(out[key]).toEqual(value);
    expect(out.nodes.every((n: { x?: number }) => typeof n.x === "number")).toBe(true);
    expect(run("validate.mjs", file).code).toBe(1);
  });

  it("explains a file it can't lay out", () => {
    const r = run("layout.mjs", write({ format: "diagrams/v1", title: "x", nodes: [{ id: "a" }], edges: [] }));
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/Can't lay out .*Every node needs an id, a stencil/);
  });

  it("places a new note clear of the annotations already there", () => {
    const d = {
      format: "diagrams/v1",
      title: "Notes",
      nodes: [{ id: "a", stencil: "service.node", label: "A", x: 40, y: 40 }],
      edges: [],
      annotations: [
        { id: "old", kind: "note", text: "Existing", x: 40, y: 172, width: 240, height: 160 },
        { id: "new", kind: "note", text: "Added" },
        { id: "caption", kind: "text", text: "Caption" },
      ],
    };
    const file = write(d);
    expect(run("layout.mjs", file).code).toBe(0);
    const boxes = read(file).annotations as { x: number; y: number; width: number; height: number }[];
    const overlaps = (a: (typeof boxes)[number], b: (typeof boxes)[number]) =>
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(boxes[0]).toEqual(d.annotations[0]);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) expect(overlaps(boxes[i], boxes[j]), `${i} / ${j}`).toBe(false);
    expect(run("validate.mjs", file).code).toBe(0);
  });
});

describe("sharing keeps everything the author wrote", () => {
  it("round-trips simulations and every kind of annotation", async () => {
    const d = {
      format: "diagrams/v1",
      title: "Everything",
      description: "Nodes, a boundary, annotations, dependencies and a simulation.",
      direction: "LR",
      groups: [{ id: "vpc", label: "VPC", tone: "aws", x: 0, y: 0, width: 800, height: 300 }],
      nodes: [
        { id: "api", stencil: "service.node", label: "API", x: 40, y: 100, group: "vpc", props: { ratePerSec: 5 } },
        { id: "q", stencil: "aws.sqs", label: "SQS", sublabel: "orders", x: 400, y: 100, group: "vpc" },
        { id: "worker", stencil: "service.go", label: "Worker", x: 900, y: 100, props: { failureRate: 0.1 } },
        { id: "dlq", stencil: "aws.sqs", label: "Orders DLQ", x: 900, y: 260 },
        { id: "kv", stencil: "vault", label: "Vault", x: 40, y: 400 },
      ],
      edges: [
        { id: "e1", from: "api", to: "q", kind: "async", label: "OrderPlaced" },
        { id: "e2", from: "q", to: "worker", kind: "async" },
        { id: "e3", from: "q", to: "dlq", kind: "async", props: { dlq: true } },
        { id: "e4", from: "api", to: "kv", relation: "secret" },
        { id: "e5", from: "worker", to: "legacy", kind: "sync" },
      ],
      annotations: [
        { id: "title", kind: "text", text: "Orders", x: 0, y: -120, width: 240, height: 80, textSize: "xl" },
        { id: "tip", kind: "note", text: "Retried 3 times", x: 400, y: 400, width: 240, height: 160, color: "yellow" },
        { id: "zone", kind: "zone", text: "Async", x: 360, y: 60, width: 320, height: 160 },
        { id: "legacy", kind: "shape", text: "Mainframe", x: 1300, y: 100, width: 200, height: 80, shape: "cylinder" },
      ],
      simulations: [
        {
          id: "outage",
          title: "Worker outage",
          seed: 3,
          scale: 1,
          multipliers: { traffic: 1, capacity: 1 },
          durationMs: 20000,
          setup: { status: { worker: "up" }, props: { worker: { replicas: 2 } } },
          traffic: [
            {
              id: "t",
              node: "api",
              label: "Orders",
              messageType: "OrderPlaced",
              shape: { kind: "constant", ratePerSec: 10, durationMs: 15000 },
            },
          ],
          timeline: [
            { atMs: 0, action: { do: "note", text: "Steady", focus: ["api"] } },
            { atMs: 5000, action: { do: "status", node: "worker", status: "down" } },
            { atMs: 10000, action: { do: "status", node: "worker", status: "up" } },
          ],
          expectations: [
            {
              id: "x",
              label: "Some dead-lettered",
              metric: { node: "q", field: "deadLettered" },
              op: ">",
              value: 0,
              when: "end",
            },
          ],
        },
      ],
    };
    const file = write(d);
    const v = run("validate.mjs", file);
    expect(v.code, v.out).toBe(0);
    const r = run("share-link.mjs", file);
    expect(r.code, r.err).toBe(0);
    const opened = await decodeShare(sharePayloadFromInput(r.out.trim())!);
    expect(opened).toEqual(d);
    const app = parseNative(JSON.stringify(d));
    expect(app.ok && app.warnings).toEqual([]);
  });
});

describe("share-link.mjs", () => {
  const cases = [
    ...examples.map((e) => [e.slug, () => path.join(root, "src", "examples", `${e.slug}.json`)] as const),
    ...docExamples().map(
      (e, i) =>
        [
          `${e.name} example ${i + 1}`,
          () => {
            const file = write(e.diagram);
            run("layout.mjs", file);
            return file;
          },
        ] as const,
    ),
  ];

  it.each(cases)("encodes %s exactly as the app does", async (_name, fixture) => {
    const file = fixture();
    const r = run("share-link.mjs", file);
    expect(r.code, r.err).toBe(0);
    const url = r.out.trim();
    expect(url.startsWith("https://www.livediagrams.dev/#d=")).toBe(true);
    const payload = sharePayloadFromInput(url)!;
    expect(payload).toMatch(/^[A-Za-z0-9_-]+$/);
    const original = read(file);
    // The payload is the minified JSON, raw-deflated, base64url without padding...
    expect(JSON.parse(inflateRawSync(Buffer.from(payload, "base64url")).toString("utf8"))).toEqual(original);
    expect(inflateRawSync(Buffer.from(payload, "base64url")).toString("utf8")).toBe(JSON.stringify(original));
    // ...the app's own encoder produces the same link, and its decoder opens it as the same diagram.
    expect(payload).toBe(await encodeShare(original));
    // Nothing the author wrote is lost: the opened diagram is the authored file, with no repairs.
    expect(await decodeShare(payload)).toEqual(original);
    const parsed = parseNative(readFileSync(file, "utf8"));
    expect(parsed.ok && parsed.warnings).toEqual([]);
  });

  it("uses --base for another host, refuses an invalid diagram, and warns when the link is long", () => {
    const ok = write(read(cases[0][1]()));
    expect(run("share-link.mjs", ok, "--base", "http://localhost:5521/").out).toMatch(/^http:\/\/localhost:5521\/#d=/);

    const bad = run("share-link.mjs", write({ format: "diagrams/v1", title: "x", nodes: [{ id: "a" }], edges: [] }));
    expect(bad.code).toBe(1);
    expect(bad.out).toBe("");
    expect(bad.err).toMatch(/fix them first/);

    let seed = 7;
    const noise = () => (seed = (seed * 48271) % 2147483647).toString(36);
    const nodes = Array.from({ length: 400 }, (_, i) => ({
      id: `n${i}-${noise()}`,
      stencil: "service.node",
      label: `svc ${noise()}`,
      sublabel: `${noise()} ${noise()}`,
      x: (i % 20) * 360,
      y: Math.floor(i / 20) * 120,
    }));
    const long = run("share-link.mjs", write({ format: "diagrams/v1", title: "Big", nodes, edges: [] }));
    expect(long.code).toBe(0);
    expect(long.out.trim().length).toBeGreaterThan(8000);
    expect(long.err).toMatch(/warning: the link is [\d,]+ characters.*\.diagram\.json file instead/);
  });
});

describe("the downloadable skill", () => {
  it("assembles byte-identical single-template exports for public examples", async () => {
    const original = await buildViewerTemplate(root);
    const files = releasedFiles(root, original);
    const assembled = assembleViewer((name) => Buffer.from(files[`scripts/lib/${name}`]));
    expect(Buffer.from(assembled).equals(Buffer.from(original))).toBe(true);
    for (const { diagram } of examples.slice(0, 3)) {
      const input: ExportInput = {
        diagram,
        iconSvgs: iconMap(root),
        theme: "light",
        startSimulation: null,
        exportedOn: "2026-11-06",
      };
      expect(Buffer.from(exportHtml(assembled, input)).equals(Buffer.from(exportHtml(original, input)))).toBe(true);
    }
  }, 30_000);

  it("replaces document authoring commands with the viewer's read-only port", async () => {
    const { modules } = await buildViewer(root);
    expect(modules.some((id) => id.endsWith("/src/export/viewer/readOnlyEditor.ts"))).toBe(true);
    expect(
      modules.filter((id) => /\/src\/editor\/(?:useEditor|arrange|layouts?|layoutCode|tidy)\.ts$/.test(id)),
    ).toEqual([]);
  }, 30_000);
  it("keeps authoring history and clipboard out while retaining the viewer's Live keyboard navigation", async () => {
    const { modules } = await buildViewer(root);
    expect(
      modules.filter((id) =>
        /\/src\/editor\/(?:useHistory|historyController|clipboard|useCanvasShortcuts)\.ts$/.test(id),
      ),
    ).toEqual([]);
    for (const adapter of ["readOnlyHistory", "readOnlyShortcuts"])
      expect(
        modules.some((id) => id.endsWith(`/src/export/viewer/${adapter}.ts`)),
        adapter,
      ).toBe(true);
  }, 30_000);
  it("excludes planning authoring and connection affordances from the read-only viewer", async () => {
    const { modules } = await buildViewer(root);
    expect(
      modules.filter((id) =>
        /\/src\/(?:planning\/(?:AdmissionFields|PlanningUpgrade)|canvas\/(?:nodes\/GrowChip|interaction\/useConnectPort|ConnectionLine))\.[jt]sx?$/.test(
          id,
        ),
      ),
    ).toEqual([]);
  }, 30_000);
  it("excludes the editor's library shells, context menus and stencil search from the read-only viewer", async () => {
    const { html, modules } = await buildViewer(root);
    expect(
      modules.filter((id) =>
        /\/(?:canvas\/(?:lazyPalette|AnnotateGroup|viewportParts)|live\/badgeViewport|components\/ContextMenu|lib\/stencil(?:Display)?Search)\.[jt]sx?$/.test(
          id,
        ),
      ),
    ).toEqual([]);
    expect(modules.filter((id) => /\/src\/canvas\/(?:useNodeTooltip\.ts|NodeTooltip\.tsx)$/.test(id))).toEqual([]);
    expect(html).not.toContain("node-tooltip-content");
    expect(html).not.toContain(".reactivate(");
    expect(html).not.toContain(".cm-layer");
    expect(html).not.toMatch(/\.ix-(?:drop|shared|save-status|storage-|password|strength|embed-locked|report)/);
    expect(modules.some((id) => id.endsWith("/src/interop/ui/toast.ts"))).toBe(false);
    expect(modules.some((id) => id.endsWith("/src/export/viewer/toast.ts"))).toBe(true);
    expect(html).not.toContain(".route-rules-table");
    expect(html).toContain(".route-swatch");
    expect(html).toContain("@keyframes cm-in");
    expect(html.includes(".insp-paired")).toBe(false);
    expect(html).toContain(".readout-disclosure");
    expect(modules.some((id) => id.endsWith("/src/styles/inspector-layout.css"))).toBe(false);
    expect(modules.some((id) => id.endsWith("/src/styles/readout.css"))).toBe(true);
    expect(
      modules.filter((id) =>
        /\/src\/(?:components\/(?:markdown\/(?:MarkdownEditor\.tsx|markdownKeys\.ts))|interop\/ui\/loadingDialog\.tsx|canvas\/(?:nodes\/(?:AnnotationEditor|AnnotationFormatting)\.tsx|PresenceLayer\.tsx|presence\.css|menus\/useCanvasMenus\.ts|placement\/(?:useCanvasEditCommands|useRailPlacement)\.ts|PresentFullscreen\.tsx|CopyNotice\.tsx|chrome\/(?:PrivateBadge|CanvasControls)\.tsx|checks\/(?:checksPanel|useBelow)\.ts|document\/useCanvasDocument\.ts)|live\/(?:session\/(?:useLiveContextMenu\.ts|EditCapacity\.tsx)|liveActions\.ts|Inject(?:Dialog|Loading|Frame)\.tsx|cacheOriginMenu\.ts|TroubleDownloadError\.tsx|SimPanelFrame\.tsx)|editor\/(?:actions|cachePolicy)\.ts|ai\/ui\/dock\.ts|palette\/(?:host|canvasHost)\.ts|lib\/(?:diagramIO|usePrivacy|exampleConversations|thumbnail)\.ts|examples\/index\.ts)$/.test(
          id,
        ),
      ),
    ).toEqual([]);
    for (const adapter of ["readOnlyDocument.ts", "canvasControls.tsx"])
      expect(
        modules.some((id) => id.endsWith(`/src/export/viewer/${adapter}`)),
        adapter,
      ).toBe(true);
    expect((await zipSkill(withFresh(readSkill(skill), releasedFiles(root, html)))).length).toBeLessThan(
      835_000 - 6_144,
    );
  }, 30_000);
  it("saves at least 6 KiB by excluding unreachable editor CSS, with every skill file retained", async () => {
    const files = readSkill(skill);
    const current = await buildViewerTemplate(root);
    const withEditorCss = await buildViewerTemplate(root, [
      {
        name: "restore-editor-css-for-size-baseline",
        enforce: "pre",
        transform(code, id) {
          if (!id.replaceAll("\\", "/").endsWith("/src/export/viewerEntry.tsx")) return;
          return code
            .replace("../styles/app-shared.css", "../styles/app.css")
            .replace("./viewer/canvas.css", "../styles/canvas.css");
        },
      },
    ]);
    const before = await zipSkill(withFresh(files, releasedFiles(root, withEditorCss)));
    const after = await zipSkill(withFresh(files, releasedFiles(root, current)));
    expect(before.length - after.length).toBeGreaterThanOrEqual(6144);
    expect(after.length).toBeLessThan(835_000);
  }, 30_000);
  it("zips the skill folder deterministically, under livediagrams/", async () => {
    const files = readSkill(skill);
    const names = files.map((f) => f.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "SKILL.md",
        "scripts/validate.mjs",
        "scripts/export-html.mjs",
        "scripts/lib/spec.json",
        "scripts/lib/viewer-template.html",
      ]),
    );
    const zip = await zipSkill(files);
    // Includes offline latency recorder/readout, markdown rendering and expanded shapes; retain download budget with headroom.
    expect(zip.length).toBeLessThan(835_000);
    expect((await zipSkill(readSkill(skill))).equals(zip)).toBe(true);
    // Read the local file entries back.
    const out = new Map<string, string>();
    let compressedSize = 0;
    for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) {
      const size = zip.readUInt32LE(at + 18);
      compressedSize += size;
      const nameLength = zip.readUInt16LE(at + 26);
      const name = zip.subarray(at + 30, at + 30 + nameLength).toString("utf8");
      const start = at + 30 + nameLength + zip.readUInt16LE(at + 28);
      out.set(name, inflateRawSync(zip.subarray(start, start + size)).toString("utf8"));
      at = start + size;
    }
    expect([...out.keys()]).toEqual(names.map((name) => `livediagrams/${name}`));
    for (const file of files) expect(out.get(`livediagrams/${file.name}`)).toBe(file.data.toString("utf8"));
    expect(out.get("livediagrams/SKILL.md")).toBe(readFileSync(path.join(skill, "SKILL.md"), "utf8"));
    // Compare against the old packager in the same run: preserve the 835 kB cap above while guarding real savings,
    // rather than ratcheting the cap down and making every future engine feature scrape bytes again.
    const zlibSize = files.reduce(
      (total, file) =>
        total +
        Math.min(
          ...[
            {},
            { memLevel: 6 },
            { memLevel: 7 },
            { memLevel: 9 },
            { memLevel: 7, strategy: constants.Z_FILTERED },
          ].map((options) => deflateRawSync(file.data, { level: 9, ...options }).length),
        ),
      0,
    );
    expect(zlibSize - compressedSize).toBeGreaterThanOrEqual(15_000);
  }, 30_000);
});

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("base64");
const csp = (html: string) => /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? "";
/** The contents of every <tag> element without attributes (the executable script, the style). */
const blocks = (html: string, tag: "script" | "style") =>
  [...html.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);

/** A skill folder's own viewer and icons. */
function viewerOf(folder: string) {
  const lib = pathToFileURL(path.join(folder, "scripts/lib") + path.sep);
  return { template: readViewer(lib), icons: readIcons(lib) };
}

// The committed one isn't compared with the current app: it is refreshed only on release (`pnpm skill:check` says how
// far it is behind). It has to work on its own.
describe.each([
  ["fresh", () => viewerOf(skill)],
  ["committed", () => viewerOf(path.join(root, SKILL_DIR))],
] as const)("the %s viewer", (_which, load) => {
  let template: string;
  let icons: Record<string, string>;
  beforeAll(() => {
    ({ template, icons } = load());
  });
  it("allows exactly its one inline script and style by hash, and nothing else", () => {
    const [script, ...moreScripts] = blocks(template, "script");
    const [style, ...moreStyles] = blocks(template, "style");
    expect(moreScripts).toEqual([]);
    expect(moreStyles).toEqual([]);
    const policy = csp(template);
    expect(policy).toContain(`script-src 'sha256-${sha256(script)}'`);
    expect(policy).toContain(`style-src 'sha256-${sha256(style)}'`);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("connect-src 'none'");
    expect(policy).not.toMatch(/unsafe-|worker-src|'self'|https?:/);
  });

  it("has the payload placeholder once, and references nothing outside itself", () => {
    expect(template.split(PAYLOAD_BLOCK)).toHaveLength(2);
    expect(template).not.toMatch(/<script[^>]+\bsrc=/);
    expect(template).not.toMatch(/<link\b(?![^>]*href="data:)/);
    const urls = [...template.matchAll(/url\(\s*["']?([^"')\s]{0,40})/g)].map((m) => m[1]);
    expect(urls.filter((u) => !/^(data:|#|$)/.test(u))).toEqual([]);
    expect(template).not.toMatch(/particleWorker|assets\/[\w.-]+\.(svg|js|css|woff2)/);
  });

  it("has an icon for every stencil it names, and the fallback", () => {
    const named = new Set(Object.values(templateStencilIcons(template)));
    expect(named.size).toBeGreaterThan(100);
    expect(Object.keys(icons)).toContain(FALLBACK_ICON);
    expect([...named].filter((icon) => !Object.hasOwn(icons, icon))).toEqual([]);
    for (const [name, svg] of Object.entries(icons)) expect(svg, name).toMatch(/^<svg[\s>]/);
  });
});

describe("the next release", () => {
  it("installs, and sync knows every file in it as generated or by its source, never both", async () => {
    const files = await buildRelease(root);
    expect(packageProblems(files)).toEqual([]);
    for (const file of Object.keys(files)) {
      const source = skillSource(file);
      expect(isGeneratedSkillFile(file), file).toBe(!(source && existsSync(path.join(root, source))));
    }
    expect(isGeneratedSkillFile(RELEASE_RECORD)).toBe(true);
  }, 120_000);
});

describe("the committed skill", () => {
  it("checks, lays out, links and exports a diagram with its own scripts", () => {
    const file = write({
      format: "diagrams/v1",
      title: "Released copy",
      nodes: [
        { id: "api", stencil: "service.node", label: "API" },
        { id: "db", stencil: "postgres", label: "Orders" },
      ],
      edges: [{ id: "e1", from: "api", to: "db", kind: "sync" }],
    });
    const committed = (script: string, ...args: string[]) => {
      const r = spawnSync(process.execPath, [path.join(root, SKILL_DIR, "scripts", script), ...args], {
        encoding: "utf8",
      });
      expect(r.status, `${script}: ${r.stderr}${r.stdout}`).toBe(0);
      return r.stdout;
    };
    committed("layout.mjs", file);
    expect(committed("validate.mjs", file)).toMatch(/^VALID /);
    expect(committed("share-link.mjs", file)).toContain("#d=");
    const target = path.join(tmp, "committed.html");
    committed("export-html.mjs", file, "--out", target);
    expect(readFileSync(target, "utf8")).toContain("Released copy");
    rmSync(target);
  });
});

describe("export-html.mjs", () => {
  it("validates and exports p2 revision, vocabulary and producer metadata without loss", () => {
    const diagram = planningP2Fixture();
    diagram.nodes[1].props = { messageKB: 128, ingestUnits: 2 };
    const file = write(diagram);
    const valid = run("validate.mjs", file);
    expect(valid.code, valid.out).toBe(0);
    const target = path.join(tmp, "html", "p2.html");
    const result = run("export-html.mjs", file, "--out", target);
    expect(result.code, result.err).toBe(0);
    const html = readFileSync(target, "utf8");
    expect(
      JSON.parse(/<script type="application\/json" id="diagram">([\s\S]*?)<\/script>/.exec(html)![1]).diagram,
    ).toEqual(diagram);
    const spec = read(path.join(skill, "scripts/lib/spec.json"));
    expect(spec.brokers["aws.sns"]).toMatchObject({
      partitioned: false,
      assignment: "subscriptions",
    });
    expect(spec.brokers["aws.kinesis"]).toMatchObject({
      partitioned: true,
      assignment: "shards",
    });
  });

  const kafka = path.join(root, "src", "examples", "kafka-order-pipeline.json");
  const out = (...parts: string[]) => path.join(tmp, "html", ...parts);

  it.each(["#fff0", "#11223344"])("exports custom colours and their alpha without loss: %s", (color) => {
    const diagram = {
      ...read(kafka),
      color,
      annotations: [{ id: "custom-note", kind: "note", text: "Note", x: 0, y: 1000, width: 240, height: 160, color }],
    };
    const target = out(`custom-${color.slice(1)}.html`);
    const result = run("export-html.mjs", write(diagram), "--out", target);
    expect(result.code, result.err).toBe(0);
    const html = readFileSync(target, "utf8");
    const exported = JSON.parse(/<script type="application\/json" id="diagram">([\s\S]*?)<\/script>/.exec(html)![1]);
    expect(exported.diagram).toEqual(diagram);
  });

  it("makes the file src/export/inject.ts makes from the skill's viewer, for every option", () => {
    // inject.mjs (byte-identical to a fresh build of inject.ts, above) behaves as inject.ts does.
    const diagram = read(kafka);
    const expected = (input: Partial<ExportInput>) =>
      exportHtml(freshTemplate, {
        diagram,
        iconSvgs: freshIcons,
        theme: "light",
        exportedOn: "2026-10-12",
        ...input,
      });
    const cases: [string[], Partial<ExportInput>][] = [
      [[], { startSimulation: "black-friday" }],
      [
        ["--theme", "dark", "--banner", "Confidential: internal use only", "--sim", "payments-outage"],
        { theme: "dark", banner: "Confidential: internal use only", startSimulation: "payments-outage" },
      ],
      [["--title", "Orders (team copy)", "--no-autoplay"], { title: "Orders (team copy)", startSimulation: null }],
    ];
    for (const [i, [args, input]] of cases.entries()) {
      const dir = out(`case${i}`);
      const r = run("export-html.mjs", kafka, "--out", dir, "--exported-on", "2026-10-12", ...args);
      expect(r.code, r.err).toBe(0);
      const file = path.join(dir, htmlFileName(input.title ?? diagram.title));
      const html = readFileSync(file, "utf8");
      // It reports the path, the file's real size and what plays.
      const kB = Math.max(1, Math.round(Buffer.byteLength(html) / 1000)).toLocaleString("en-US");
      const sim = diagram.simulations.find((x: { id: string }) => x.id === input.startSimulation);
      const [first, note] = r.out.trim().split("\n");
      expect(first).toBe(`${file} (${kB} kB${sim ? `, plays "${sim.title}" when opened` : ""})`);
      expect(note).toMatch(/^Private: .*no network requests.*only people who have the file can open it/);
      expect(html === expected(input), args.join(" ") || "defaults").toBe(true);
      // The payload is a data block: the policy still matches the untouched script and style.
      expect(csp(html)).toBe(csp(freshTemplate));
      expect(blocks(html, "script")).toEqual(blocks(freshTemplate, "script"));
    }
  });

  it("exports a private diagram, which share-link.mjs refuses", () => {
    const file = write({ ...read(kafka), title: "Ledger flow", private: true });
    const valid = run("validate.mjs", file);
    expect(valid.code, valid.out).toBe(0);
    expect(valid.out).not.toMatch(/warning:/);
    const link = run("share-link.mjs", file);
    expect(link.code).toBe(1);
    expect(link.out).toBe("");
    expect(link.err).toMatch(/private diagram.*export-html.mjs/);
    const r = run("export-html.mjs", file, "--out", out("private.html"));
    expect(r.code, r.err).toBe(0);
    expect(readFileSync(out("private.html"), "utf8")).toContain('"private":true');
  });

  it("refuses a file the viewer wouldn't show as made, before writing anything", () => {
    // Valid, but escaping its 2,000,100 "<" (6 characters each in the payload) takes it past the viewer's budget.
    const big = write({
      format: "diagrams/v1",
      title: "Big",
      description: "<".repeat(2_000_100),
      nodes: [{ id: "a", stencil: "postgres", label: "A", x: 0, y: 0 }],
      edges: [],
    });
    expect(run("validate.mjs", big).code).toBe(0);
    const tooBig = run("export-html.mjs", big, "--out", out("big"));
    expect(tooBig.code).toBe(1);
    expect(tooBig.err).toMatch(/the viewer wouldn't show the file as made\. It's too large to open/);
    expect(existsSync(out("big"))).toBe(false);
    // The viewer shows at most 300 characters of banner.
    const banner = run("export-html.mjs", kafka, "--out", out("banner"), "--banner", "x".repeat(301));
    expect(banner.code).toBe(1);
    expect(banner.err).toMatch(/The banner is too long: the viewer shows at most 300 characters/);
    expect(existsSync(out("banner"))).toBe(false);
  });

  it("refuses an invalid diagram and bad options, and writes nothing", () => {
    const broken = run(
      "export-html.mjs",
      write({ format: "diagrams/v1", title: "x", nodes: [{ id: "a" }], edges: [] }),
    );
    expect(broken.code).toBe(1);
    expect(broken.err).toMatch(/fix them first/);
    const unplaced = write({
      format: "diagrams/v1",
      title: "x",
      nodes: [{ id: "a", stencil: "postgres", label: "A" }],
      edges: [],
    });
    expect(run("export-html.mjs", unplaced).err).toMatch(/layout\.mjs/);
    expect(run("export-html.mjs", kafka, "--theme", "blue").code).toBe(2);
    expect(run("export-html.mjs", kafka, "--sim", "nope").err).toMatch(/isn't one of this diagram's simulations/);
    expect(run("export-html.mjs", kafka, "--colour", "red").code).toBe(2);
    expect(run("export-html.mjs").code).toBe(2);
    expect(existsSync(path.join(root, "src", "examples", "Kafka order pipeline.html"))).toBe(false);
    expect(readdirSync(tmp).filter((f) => f.endsWith(".html"))).toEqual([]);
  });

  it("--password: the app's encryption, explicit password input, nothing readable in the file", async () => {
    const diagram = read(kafka);
    const password = " quartz meadow tangle 81 ";
    const dir = out("locked");
    const passwordFile = path.join(tmp, "password.txt");
    writeFileSync(passwordFile, password + "\r\n");
    const r = run(
      "export-html.mjs",
      kafka,
      "--password-file",
      passwordFile,
      "--out",
      dir,
      "--banner",
      "Confidential: internal use only",
      "--exported-on",
      "2026-10-12",
    );
    expect(r.code, r.err).toBe(0);
    expect(r.err).toBe("");
    // Its name and title say nothing of the diagram: the neutral title and a random suffix.
    const first = r.out.trim().split("\n")[0];
    expect(first).toMatch(/Diagram \(password protected\) [a-z2-9]{5}\.html \([\d,]+ kB, password protected, plays "/);
    const file = first.replace(/ \([\d,]+ kB.*$/, "");
    expect(path.dirname(file)).toBe(dir);
    expect(r.out).toMatch(/only people with the password can open it.*Send the password separately/);
    const html = readFileSync(file, "utf8");
    expect(html).toContain(`<title>${LOCKED_TITLE}</title>`);
    for (const text of [diagram.title, "Confidential", ...diagram.nodes.map((n: { label: string }) => n.label)])
      expect(html.includes(text), text).toBe(false);
    // The policy and script are the template's; the block is the token and the theme.
    expect(csp(html)).toBe(csp(freshTemplate));
    expect(blocks(html, "script").slice(-1)).toEqual(blocks(freshTemplate, "script").slice(-1));
    const block = /<script type="application\/json" id="diagram">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
    const locked = JSON.parse(block) as { version: number; encrypted: string; theme: string };
    expect(Object.keys(locked).sort()).toEqual(["encrypted", "theme", "version"]);
    // The app's own decryption opens it into the payload the app would have made.
    const text = await unlockPayloadText(locked.encrypted, password, 50_000_000);
    expect(JSON.parse(text)).toEqual(
      buildPayload(freshTemplate, {
        diagram,
        iconSvgs: freshIcons,
        theme: "light",
        banner: "Confidential: internal use only",
        startSimulation: "black-friday",
        exportedOn: "2026-10-12",
      }),
    );
    await expect(unlockPayloadText(locked.encrypted, "quartz meadow tangle 18", 50_000_000)).rejects.toThrow(
      /doesn't open this file/,
    );
  }, 60_000);

  it("never replaces a file: protected exports get names of their own, a taken name the next free one", () => {
    const dir = out("collide");
    const password = "quartz meadow tangle 81";
    const other = write({ ...read(kafka), title: "Another diagram" });
    // Two different diagrams, protected, into one folder: two files, each still the one exported.
    const a = run("export-html.mjs", kafka, "--password", password, "--out", dir);
    const b = run("export-html.mjs", other, "--password", password, "--out", dir);
    expect([a.code, b.code], a.err + b.err).toEqual([0, 0]);
    const [fileA, fileB] = [a, b].map((r) => r.out.split("\n")[0].replace(/ \([\d,]+ kB.*$/, ""));
    expect(fileA).not.toBe(fileB);
    expect(readdirSync(dir).sort()).toEqual([path.basename(fileA), path.basename(fileB)].sort());
    expect(readFileSync(fileA, "utf8")).not.toBe(readFileSync(fileB, "utf8"));
    // A default name that's taken: the next free one, and the script says so.
    const plain1 = run("export-html.mjs", kafka, "--out", dir);
    const plain2 = run("export-html.mjs", kafka, "--out", dir);
    expect([plain1.code, plain2.code]).toEqual([0, 0]);
    expect(plain2.out).toContain(path.join(dir, "Kafka order pipeline (2).html"));
    expect(plain2.err).toMatch(
      /Kafka order pipeline\.html already exists there, so this one is Kafka order pipeline \(2\)\.html/,
    );
    // A named --out that exists: refused, untouched, unless --force.
    const named = path.join(dir, "Kafka order pipeline.html");
    const before = readFileSync(named, "utf8");
    const refused = run("export-html.mjs", kafka, "--password", password, "--out", named);
    expect(refused.code).toBe(1);
    expect(refused.err).toMatch(/already exists\. Nothing was written.*--force/);
    expect(readFileSync(named, "utf8")).toBe(before);
    const forced = run("export-html.mjs", kafka, "--password", password, "--out", named, "--force");
    expect(forced.code, forced.err).toBe(0);
    expect(readFileSync(named, "utf8")).toContain(`<title>${LOCKED_TITLE}</title>`);
  }, 60_000);

  it("requires explicit password input and rejects invalid inputs without writing or echoing", () => {
    const dir = out("refused");
    for (const option of ["--password", "--password-file"]) {
      const none = run("export-html.mjs", kafka, option, "--out", dir);
      expect(none.code).toBe(2);
      expect(none.err).toContain(`${option} needs a value`);
    }
    const missing = run("export-html.mjs", kafka, "--password-file", path.join(tmp, "missing"), "--out", dir);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("Could not read --password-file");
    const inline = run("export-html.mjs", kafka, "--password=secret-value", "--out", dir);
    expect(inline.code).toBe(2);
    expect(inline.err).not.toContain("secret-value");
    const both = run("export-html.mjs", kafka, "--password", "secret-value", "--password-file", "unused", "--out", dir);
    expect(both.code).toBe(2);
    expect(both.err).not.toContain("secret-value");
    // The viewer's password box is one line: a password with a line break left in could never unlock the file.
    const multiline = path.join(tmp, "multiline-password.txt");
    writeFileSync(multiline, "correct horse battery\n\n");
    const broken = run("export-html.mjs", kafka, "--password-file", multiline, "--out", dir);
    expect(broken.code).toBe(1);
    expect(broken.err).toContain("can't contain a line break");
    expect(broken.err).not.toContain("correct horse");
    const literal = run("export-html.mjs", kafka, "--password", "correct horse\rbattery", "--out", dir);
    expect(literal.code).toBe(1);
    expect(literal.err).toContain("can't contain a line break");
    const short = run("export-html.mjs", kafka, "--password", "short", "--out", dir);
    expect(short.code).toBe(1);
    expect(short.err).toMatch(/at least 8 characters/);
    expect(existsSync(dir)).toBe(false);
    const weak = run("export-html.mjs", kafka, "--password", "password1", "--out", dir);
    expect(weak.code, weak.err).toBe(0);
    expect(weak.err).toMatch(/^warning: Easy to guess/);
    expect(weak.out + weak.err).not.toContain("password1");
    const source = readFileSync(path.join(skill, "scripts/export-html.mjs"), "utf8");
    expect(source).not.toMatch(/process\.env|stdin|setRawMode/);
  }, 60_000);

  it("uses nothing that could reach the network", () => {
    for (const f of ["export-html.mjs", "lib/inject.mjs", "lib/check.mjs"]) {
      const code = readFileSync(path.join(skill, "scripts", f), "utf8");
      expect(code, f).not.toMatch(/node:(http|https|net|dgram|tls|dns)\b|\bfetch\(|XMLHttpRequest|WebSocket/);
    }
  });
});

describe("releasing the viewer", () => {
  it("keeps the directory version fixed and its manifest outside the downloadable skill", () => {
    const manifest = JSON.parse(readFileSync(path.join(root, ".claude-plugin", "marketplace.json"), "utf8"));
    expect(manifest.plugins[0]).not.toHaveProperty("version");
    const plugin = read(path.join(skill, ".claude-plugin", "plugin.json"));
    expect(plugin).toHaveProperty("version", "1.0.0");
    expect(readSkill(skill).every((f) => f.name === "SKILL.md" || /^(reference|scripts)\//.test(f.name))).toBe(true);
  });

  it("a release that fails partway changes nothing, so a retry refreshes both assets", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "livediagrams-release-"));
    try {
      const asset = path.join(dir, "viewer-template.html");
      const icons = path.join(dir, "icons.json");
      writeFileSync(asset, "old template");
      writeFileSync(icons, "old icons");
      const files = { [asset]: "new template…", [icons]: "new icons" };
      const state = () => [asset, icons].map((f) => readFileSync(f, "utf8"));
      const listing = () => readdirSync(dir).sort();
      const before = state();

      // The second asset's swap fails: the assets already swapped get their old contents back.
      let failIcons = true;
      const fs: ReleaseFs = {
        readFileSync: (f) => readFileSync(f),
        writeFileSync: (f, t) => {
          writeFileSync(f, t);
        },
        renameSync: (from, to) => {
          if (failIcons && to === icons) throw new Error("disk full");
          renameSync(from, to);
        },
        rmSync: (f, o) => rmSync(f, o),
        existsSync: (f) => existsSync(f),
      };
      expect(() => applyRelease(files, fs)).toThrow(/disk full/);
      expect(state()).toEqual(before);
      expect(listing()).toEqual(["icons.json", "viewer-template.html"]);
      // Staging fails: nothing is swapped at all.
      failIcons = false;
      const readOnly: ReleaseFs = {
        ...fs,
        writeFileSync: () => {
          throw new Error("read-only");
        },
      };
      expect(() => applyRelease(files, readOnly)).toThrow(/read-only/);
      expect(state()).toEqual(before);

      // The retry sees the same stale files, and completes.
      applyRelease(files, fs);
      expect(state()).toEqual(["new template…", "new icons"]);
      expect(readFileSync(asset).subarray(0, 3).toString("hex")).not.toBe("efbbbf");
      expect(listing()).toEqual(["icons.json", "viewer-template.html"]);
    } finally {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it("replaces the entire viewer asset set as chunks shrink and grow, preserving unrelated skill files", () => {
    const dir = mkdtempSync(path.join(tmp, "release-"));
    const unrelated = {
      "SKILL.md": "# Skill…\n",
      "reference/icons.json": "{}\n",
      "scripts/lib/viewer.mjs": "export const viewer = true;\n",
      "scripts/lib/inject.mjs": "export const inject = true;\n",
    };
    const small = releasedFiles(dir, "<script>(()=>{let x=1;})();</script>");
    // Two statements that cannot share a chunk, a binary font in CSS and an extra icon shard.
    const icons = path.join(dir, "src/stencils/icons");
    mkdirSync(icons, { recursive: true });
    writeFileSync(path.join(icons, `${FALLBACK_ICON}.svg`), "<svg/>");
    const text = "x".repeat(FILE_LIMIT / 2);
    const large = releasedFiles(
      dir,
      `<style>@font-face{src:url(data:font/woff2;base64,AP+A)}</style>` +
        `<script>(()=>{let x="${text}";let y="${text}";})();</script>`,
    );
    for (const asset of ["viewer-1.js", "viewer-font-0.woff2", "icons-0.json"]) {
      expect(large).toHaveProperty([`scripts/lib/${asset}`]);
      expect(small).not.toHaveProperty([`scripts/lib/${asset}`]);
    }

    for (const [name, data] of Object.entries({ ...unrelated, ...large })) {
      const file = path.join(dir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, data);
    }
    let files = readSkill(dir);
    for (const fresh of [small, large]) {
      files = withFresh(files, fresh);
      const expected: Record<string, ReleaseFile> = { ...unrelated, ...fresh };
      expect(files.map((file) => file.name)).toEqual(Object.keys(expected).sort());
      for (const { name, data } of files) expect(data.equals(Buffer.from(expected[name])), name).toBe(true);
    }
  });

  it("a fresh template and icons replace the ones in a folder", () => {
    const files = readSkill(skill);
    const fresh = releasedFiles(root, "<!doctype html><title>fresh</title>\n");
    const served = withFresh(files, fresh);
    expect(assembleViewer((name) => served.find((f) => f.name === `scripts/lib/${name}`)!.data)).toBe(
      "<!doctype html><title>fresh</title>\n",
    );
    const iconFiles = JSON.parse(served.find((f) => f.name === RELEASED.icons)!.data.toString("utf8")) as string[];
    expect(
      Object.assign(
        {},
        ...iconFiles.map((name) =>
          JSON.parse(served.find((f) => f.name === `scripts/lib/${name}`)!.data.toString("utf8")),
        ),
      ),
    ).toEqual(iconMap(root));
    expect(served.find((f) => f.name === "SKILL.md")).toBe(files.find((f) => f.name === "SKILL.md"));
    expect(() => withFresh(files, { "scripts/lib/nope.html": "" })).toThrow(/no scripts\/lib\/nope\.html/);
  });
});
