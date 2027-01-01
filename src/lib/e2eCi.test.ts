import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import console from "node:console";
import { afterEach, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { buildArtifacts, requiredProfiles, verifyArtifacts } from "../../scripts/ci/e2e-builds.mjs";
import { balancedShard, timingsFromLog } from "../../scripts/ci/balanced-sequencer.mjs";
import { E2E_PROFILES } from "../../scripts/e2e-profiles.mjs";
import { planShards, updateTimings } from "../../scripts/e2e-shard.mjs";

const roots: string[] = [];
function fixture() {
  mkdirSync("tests/.output", { recursive: true });
  const root = mkdtempSync(resolve("tests/.output/ci-e2e-"));
  roots.push(root);
  mkdirSync(join(root, "tests/e2e"), { recursive: true });
  return root;
}
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

it("builds each required variant once and preserves conditional self-host profiles", async () => {
  const specs = ["tests/e2e/self-host.spec.ts", "tests/e2e/self-host-locked.spec.ts"];
  const build = vi.fn().mockResolvedValue(0);
  await buildArtifacts(specs, build);
  expect(build.mock.calls.map(([name]) => name)).toEqual(["e2e", "preview", "internal", "locked"]);
  expect(requiredProfiles("dev", [specs[1]])).toEqual(["e2e", "preview", "locked"]);
  expect(requiredProfiles("build", ["tests/e2e/smoke.spec.ts"])).toEqual(["e2e", "preview"]);
  expect(() => requiredProfiles("other", specs)).toThrow("target");
  build.mockReset().mockImplementation(async (name) => (name === "preview" ? 1 : 0));
  await expect(buildArtifacts(specs, build)).rejects.toThrow("preview");
  expect(build).toHaveBeenCalledTimes(4);
});

it("fails on missing shared builds and requires only the self-host variants a shard serves", () => {
  const root = fixture();
  for (const name of ["e2e", "preview", "internal"] as const) {
    const dir = join(root, E2E_PROFILES[name].outDir);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), name);
  }
  expect(() => verifyArtifacts("build", ["tests/e2e/self-host.spec.ts"], root)).not.toThrow();
  expect(() => verifyArtifacts("build", ["tests/e2e/self-host-locked.spec.ts"], root)).toThrow(
    "Missing prebuilt locked",
  );
  rmSync(join(root, E2E_PROFILES.e2e.outDir, "index.html"));
  expect(() => verifyArtifacts("build", ["tests/e2e/smoke.spec.ts"], root)).toThrow("Missing prebuilt e2e");
  expect(() => verifyArtifacts("dev", ["tests/e2e/smoke.spec.ts"], root)).toThrow("Missing prebuilt e2e");
});

it("uses whole-file greedy duration bins with disjoint and complete coverage", () => {
  const root = fixture();
  const seconds = { "a.spec.ts": 12, "b.spec.ts": 8, "c.spec.ts": 4, "d.spec.ts": 2, "e.spec.ts": 1 };
  for (const file of Object.keys(seconds)) writeFileSync(join(root, "tests/e2e", file), "");
  writeFileSync(join(root, "tests/e2e-timings.json"), JSON.stringify({ seconds }));
  const shards = planShards(2, root);
  expect(shards.map((s) => s.seconds)).toEqual([14, 13]);
  expect(shards.flatMap((s) => s.files).sort()).toEqual(Object.keys(seconds));
  expect(planShards(2, root)).toEqual(shards);
});

it("uses native file costs only when their timing profile is explicitly selected", () => {
  const root = fixture();
  for (const file of ["a.spec.ts", "b.spec.ts", "c.spec.ts"]) writeFileSync(join(root, "tests/e2e", file), "");
  writeFileSync(
    join(root, "tests/e2e-timings.json"),
    JSON.stringify({ seconds: { "a.spec.ts": 10, "b.spec.ts": 2, "c.spec.ts": 1 } }),
  );
  const profile = "tests/e2e-timings-macos.json";
  writeFileSync(join(root, profile), JSON.stringify({ seconds: { "a.spec.ts": 1, "b.spec.ts": 2, "c.spec.ts": 10 } }));
  const linux = planShards(2, root);
  vi.stubEnv("E2E_TIMINGS", profile);
  expect(planShards(2, root).map((shard) => shard.files)).toEqual([["c.spec.ts"], ["a.spec.ts", "b.spec.ts"]]);
  vi.stubEnv("E2E_TIMINGS", "tests/missing.json");
  expect(() => planShards(2, root)).toThrow("Missing E2E timing profile");
  vi.stubEnv("E2E_TIMINGS", "");
  expect(planShards(2, root)).toEqual(linux);
});

it("refreshes a new native timing profile from complete children, excluding interrupted checkpoints", () => {
  const root = fixture();
  writeFileSync(join(root, "tests/e2e/a.spec.ts"), "");
  const linux = JSON.stringify({ seconds: { "a.spec.ts": 20 } });
  writeFileSync(join(root, "tests/e2e-timings.json"), linux);
  const reports = join(root, "download");
  mkdirSync(reports);
  const report = (duration: number) => ({
    suites: [
      {
        specs: [
          {
            file: "a.spec.ts",
            title: "a test",
            line: 1,
            tests: [{ projectName: "chromium", results: [{ status: "passed", duration }] }],
          },
        ],
      },
    ],
  });
  writeFileSync(
    join(reports, "native-results.json"),
    JSON.stringify({
      native: [
        { source: "e1", report: report(3000) },
        { source: "e2", report: { ...report(1000), interrupted: true } },
      ],
    }),
  );
  vi.stubEnv("E2E_TIMINGS", "tests/e2e-timings-macos.json");
  updateTimings([reports], root);
  expect(JSON.parse(readFileSync(join(root, "tests/e2e-timings-macos.json"), "utf8")).seconds).toEqual({
    "a.spec.ts": 3,
  });
  expect(readFileSync(join(root, "tests/e2e-timings.json"), "utf8")).toBe(linux);
});

it.each([undefined, "{", "{}", "null", '{"seconds":null}', '{"seconds":{"a.spec.ts":"100"}}'])(
  "uses a count split when no valid duration data exists: %s",
  (data) => {
    const root = fixture();
    for (const file of ["a.spec.ts", "b.spec.ts", "c.spec.ts", "d.spec.ts", "e.spec.ts"])
      writeFileSync(join(root, "tests/e2e", file), "");
    if (data !== undefined) writeFileSync(join(root, "tests/e2e-timings.json"), data);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(planShards(2, root)).toEqual([
      { files: ["a.spec.ts", "c.spec.ts", "e.spec.ts"], seconds: 3 },
      { files: ["b.spec.ts", "d.spec.ts"], seconds: 2 },
    ]);
  },
);

it("keeps measured weights when new or invalid specs need estimates", () => {
  const root = fixture();
  const seconds = { "a.spec.ts": 100, "b.spec.ts": 10, "c.spec.ts": 10, "d.spec.ts": 0 };
  for (const file of [...Object.keys(seconds), "e.spec.ts"]) writeFileSync(join(root, "tests/e2e", file), "");
  writeFileSync(join(root, "tests/e2e-timings.json"), JSON.stringify({ seconds }));
  vi.spyOn(console, "error").mockImplementation(() => {});
  const shards = planShards(2, root);
  expect(shards).toEqual([
    { files: ["a.spec.ts"], seconds: 100 },
    { files: ["b.spec.ts", "c.spec.ts", "d.spec.ts", "e.spec.ts"], seconds: 100 },
  ]);
  expect(shards.flatMap((shard) => shard.files).sort()).toEqual([...Object.keys(seconds), "e.spec.ts"]);
});

it("refreshes timings from a download directory, averaging first passes while ignoring retries and failures", () => {
  const root = fixture();
  for (const file of ["a.spec.ts", "b.spec.ts"]) writeFileSync(join(root, "tests/e2e", file), "");
  writeFileSync(
    join(root, "tests/e2e-timings.json"),
    JSON.stringify({ seconds: { "b.spec.ts": 7, "deleted.spec.ts": 10 } }),
  );
  const reports = join(root, "download");
  mkdirSync(reports);
  const spec = (file: string, results: { status: string; duration: number }[]) => ({
    file,
    title: file,
    line: 1,
    tests: [{ projectName: "chromium", results }],
  });
  for (const [i, duration] of [1000, 3000].entries()) {
    const dir = join(reports, `e2e-durations-${i + 1}`);
    mkdirSync(dir);
    writeFileSync(
      join(dir, "results.json"),
      JSON.stringify({
        suites: [
          {
            suites: [
              {
                specs: [
                  spec("a.spec.ts", [
                    { status: "passed", duration },
                    { status: "passed", duration: 90000 },
                  ]),
                  spec("b.spec.ts", [
                    { status: "failed", duration: 90000 },
                    { status: "passed", duration: 1000 },
                  ]),
                ],
              },
            ],
          },
        ],
      }),
    );
  }
  updateTimings([reports], root);
  expect(JSON.parse(readFileSync(join(root, "tests/e2e-timings.json"), "utf8")).seconds).toEqual({
    "a.spec.ts": 2,
    "b.spec.ts": 7,
  });
  expect(() => updateTimings([], root)).toThrow("at least one");
});

it("ignores interrupted timing reports so incomplete files retain their previous measured cost", () => {
  const root = fixture();
  for (const file of ["a.spec.ts", "b.spec.ts"]) writeFileSync(join(root, "tests/e2e", file), "");
  const timingFile = join(root, "tests/e2e-timings.json");
  writeFileSync(timingFile, JSON.stringify({ seconds: { "a.spec.ts": 5, "b.spec.ts": 7 } }));
  const spec = (file: string) => ({
    file,
    title: file,
    line: 1,
    tests: [{ projectName: "chromium", results: [{ status: "passed", duration: 1000 }] }],
  });
  const complete = join(root, "complete.json");
  writeFileSync(
    complete,
    JSON.stringify({
      stats: { startTime: "2026-12-12T04:35:00Z" },
      suites: [{ title: "a.spec.ts", suites: [{ title: "group", specs: [spec("a.spec.ts")] }] }],
    }),
  );
  const partial = join(root, "partial.json");
  // Checkpoints flatten suite titles and may contain only the cheapest tests of a file.
  writeFileSync(
    partial,
    JSON.stringify({ interrupted: true, suites: [{ specs: [spec("a.spec.ts"), spec("b.spec.ts")] }] }),
  );
  updateTimings([complete, partial], root);
  expect(JSON.parse(readFileSync(timingFile, "utf8")).seconds).toEqual({ "a.spec.ts": 1, "b.spec.ts": 7 });
  expect(JSON.parse(readFileSync(timingFile, "utf8")).measurement).toEqual({
    firstRun: "2026-12-12T04:35:00Z",
    lastRun: "2026-12-12T04:35:00Z",
    files: ["a.spec.ts"],
  });
  expect(() => updateTimings([partial], root)).toThrow("No successful first attempts");
});

it("wires the chosen shards to one artifact producer and skips browser installs in the image", () => {
  const { jobs } = parse(readFileSync(".github/workflows/ci.yml", "utf8"));
  const action = parse(readFileSync(".github/actions/e2e/action.yml", "utf8"));
  const steps = action.runs.steps as {
    name?: string;
    uses?: string;
    run?: string;
    if?: string;
    env?: Record<string, string>;
    with?: Record<string, string>;
  }[];
  const producer = jobs["e2e-build"];
  expect(producer.needs).toBeUndefined();
  expect(jobs.e2e.needs).toContain("changes");
  expect(producer.steps.filter((s: { run?: string }) => s.run === "node scripts/ci/e2e-builds.mjs build")).toHaveLength(
    1,
  );
  const artifact = producer.steps.find((s: { uses?: string }) => s.uses?.startsWith("actions/upload-artifact"));
  expect(artifact.with.name).toBe("e2e-builds");
  expect(artifact.with.path.trim().split("\n")).toEqual(Object.values(E2E_PROFILES).map((p) => p.outDir));
  expect(jobs.e2e.needs).toContain("e2e-build");
  expect(jobs.e2e.name).toBe("E2E ${{ matrix.shard }}/${{ strategy.job-total }}");
  expect(jobs.e2e.strategy.matrix.shard).toBe("${{ fromJSON(needs.changes.outputs.shards) }}");
  expect(jobs.e2e.env.E2E_SPECS).toBe("${{ needs.changes.outputs.specs }}");
  expect(jobs.e2e.container.image).toBe("${{ needs.e2e-build.outputs.playwright-image }}");
  expect(jobs.e2e.container.options).toContain("--ipc=host");
  expect(jobs.e2e.steps.find((s: { uses?: string }) => s.uses === "./.github/actions/e2e").with).toMatchObject({
    "builds-artifact": "e2e-builds",
    "browser-setup": "image",
  });
  expect(steps.find((s) => s.name === "Local builds")?.if).toBe("inputs.builds-artifact == ''");
  expect(steps.find((s) => s.name === "Download shared E2E builds")?.with?.path).toBe("tests/.output");
  for (const step of steps.filter(
    (s) => s.uses?.includes("chromium-cache") || s.name === "Browser system dependencies",
  ))
    expect(step.if).toContain("inputs.browser-setup == 'install'");
  expect(steps.find((s) => s.name === "Local builds")?.run).toContain('if [ "$BROWSER_SETUP" = "install" ]; then');
  expect(steps.find((s) => s.name === "Local builds")?.run).toContain(
    'node scripts/ci/e2e-builds.mjs build "$TARGET" "${specs[@]}"',
  );
  expect(steps.find((s) => s.name === "Playwright")?.env).toMatchObject({
    E2E_PREBUILT: "1",
    E2E_GATE: "1",
    E2E_PORT: "6400",
    E2E_LOCKED_PORT: "6404",
  });
  expect(jobs.ci.needs).toContain("e2e-build");
  expect(jobs.ci.name).toBe("CI");
  expect(jobs.checks.name).toBe("Types, lint, unit, build");
  expect(jobs["e2e-report"].needs).toBe("e2e");
  expect(jobs.e2e.steps.find((s: { name?: string }) => s.name === "Upload blob report").with.name).toBe(
    "blob-report-${{ matrix.shard }}",
  );
  expect(jobs.e2e.steps.find((s: { name?: string }) => s.name === "Upload durations").with.name).toBe(
    "e2e-durations-${{ matrix.shard }}",
  );
});

// The steps' own scripts, with `gh` and `git` answered from here. Windows' plain `bash` may be WSL's, so there it
// needs Git Bash.
const TREE = "a".repeat(40);
const inBash = it.skipIf(process.platform === "win32" && !process.env.MSYSTEM);
const workflow = () => parse(readFileSync(".github/workflows/ci.yml", "utf8"));
function tested({ tree = TREE, marker = "77", run = "pull_request .github/workflows/ci.yml success" }) {
  const step = workflow().jobs.changes.steps.find((s: { id?: string }) => s.id === "tested");
  const out = join(fixture(), "output");
  writeFileSync(out, "");
  const stubs = `git() { echo "$PR_TREE"; }
  gh() {
    case "$*" in
      *"artifacts?name=ci-tested-tree-${TREE} "*) echo "$MARKER" ;;
      *"/actions/runs/"*) echo "$RUN" ;;
    esac
  }
`;
  const result = spawnSync("bash", ["-eo", "pipefail", "-c", stubs + step.run], {
    encoding: "utf8",
    env: {
      ...process.env,
      MARKER: marker,
      RUN: run,
      PR_TREE: tree,
      REPO: "o/r",
      REPO_ID: "1",
      GITHUB_OUTPUT: out.replaceAll("\\", "/"),
    },
  });
  expect(result.status, result.stderr).toBe(0);
  return readFileSync(out, "utf8");
}

inBash("counts a tree as tested only for a passing run of this workflow on exactly that tree", () => {
  expect(tested({})).toBe(`tree=${TREE}\npassed=true\n`);
  expect(tested({ run: "push .github/workflows/ci.yml success" })).toContain("passed=true");
  for (const no of [
    { marker: "" },
    { tree: "d".repeat(40) },
    { tree: "" },
    { run: "pull_request .github/workflows/ci.yml failure" },
    { run: "pull_request .github/workflows/other.yml success" },
    { run: "workflow_dispatch .github/workflows/ci.yml success" },
  ])
    expect(tested(no)).not.toContain("passed");
});

/** The gate's verdict for some job results. */
function gate(results: Record<string, string>) {
  const step = workflow().jobs.ci.steps.find((s: { name?: string }) => s.name === "Check results");
  const ok = { CHANGES: "success", CHECKS: "success", SELF_HOST: "success", PARITY: "success" };
  return spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
    encoding: "utf8",
    env: { ...process.env, ...ok, E2E: "success", E2E_BUILD: "success", SPECS: "", ...results },
  }).status;
}

inBash("passes the required check only for a finished decision and the browser tests it asked for", () => {
  const skipped = { E2E: "skipped", E2E_BUILD: "skipped" };
  expect(gate({ SCOPE: "full" })).toBe(0);
  expect(gate({ SCOPE: "partial", SPECS: "a.spec.ts" })).toBe(0);
  for (const SCOPE of ["none", "tested"]) expect(gate({ SCOPE, ...skipped })).toBe(0);
  for (const bad of [
    // The selection failed, was cancelled, was skipped, or finished without an answer.
    { SCOPE: "", CHANGES: "failure", ...skipped },
    { SCOPE: "none", CHANGES: "cancelled", ...skipped },
    { SCOPE: "none", CHANGES: "skipped", ...skipped },
    { SCOPE: "", ...skipped },
    { SCOPE: "other", ...skipped },
    { SCOPE: "partial" },
    // Tests that had to run and didn't.
    ...["full", "partial"].flatMap((SCOPE) =>
      ["failure", "cancelled", "skipped"].flatMap((result) => [
        { SCOPE, SPECS: "a.spec.ts", E2E: result },
        { SCOPE, SPECS: "a.spec.ts", E2E_BUILD: result },
      ]),
    ),
    { SCOPE: "full", CHECKS: "failure" },
    { SCOPE: "full", PARITY: "cancelled" },
    { SCOPE: "full", SELF_HOST: "failure" },
  ] as Record<string, string>[])
    expect(gate(bad), JSON.stringify(bad)).toBe(1);
});

it("keeps a selection apart from a full pass, and lets master's newest push finish", () => {
  const { on, concurrency, jobs, permissions } = workflow();
  for (const step of jobs.ci.steps.slice(1))
    expect(step.if).toBe("needs.changes.outputs.scope == 'full' || needs.changes.outputs.scope == 'tested'");
  expect(on.pull_request.types).toEqual(["opened", "synchronize", "reopened", "labeled"]);
  expect(concurrency["cancel-in-progress"]).toBe("${{ github.ref != 'refs/heads/master' }}");
  expect(jobs.ci.if).toBe("always()");
  expect(permissions).toEqual({ contents: "read" });
  // Only the report on master may write, and only issues.
  const writers = Object.entries(jobs as Record<string, { permissions?: Record<string, string> }>).filter(([, job]) =>
    Object.values(job.permissions ?? {}).includes("write"),
  );
  expect(writers.map(([name]) => name)).toEqual(["master-failure"]);
  expect(jobs["master-failure"].permissions).toEqual({ actions: "read", contents: "read", issues: "write" });
  expect(jobs["master-failure"].if).toContain("github.ref == 'refs/heads/master'");
});

it("plans only the chosen spec files, and refuses a name that isn't one", () => {
  const root = fixture();
  for (const file of ["a.spec.ts", "b.spec.ts", "c.spec.ts"]) writeFileSync(join(root, "tests/e2e", file), "");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubEnv("E2E_SPECS", "c.spec.ts a.spec.ts");
  expect(planShards(1, root)[0].files).toEqual(["a.spec.ts", "c.spec.ts"]);
  vi.stubEnv("E2E_SPECS", "gone.spec.ts");
  expect(() => planShards(1, root)).toThrow("unknown spec files");
  vi.stubEnv("E2E_SPECS", "");
  expect(planShards(1, root)[0].files).toHaveLength(3);
});

it("deals unit test files out by measured time, each to exactly one shard", () => {
  const seconds = { a: 100, b: 60, c: 50 };
  const files = ["a", "b", "c", "d"];
  const shards = [1, 2].map((i) => balancedShard(files, i, 2, seconds));
  expect(shards).toEqual([
    ["a", "d"],
    ["b", "c"],
  ]);
  expect(
    timingsFromLog(" ✓  unit  src/a.test.ts (3 tests | 1 skipped) 1600ms\n ✓ heavy src/b.heavy.test.tsx (1 test) 90ms"),
  ).toEqual({ "src/a.test.ts": 2, "src/b.heavy.test.tsx": 0 });
});
