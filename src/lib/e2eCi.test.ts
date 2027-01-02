import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import console from "node:console";
import { afterEach, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { balancedShard, timingsFromLog } from "../../scripts/ci/balanced-sequencer.mjs";
import { docsOnly } from "../../scripts/ci/docs-only.mjs";
import { buildArtifacts, requiredProfiles, verifyArtifacts } from "../../scripts/ci/e2e-builds.mjs";
import { notRun, SKIPS_WHOLE } from "../../scripts/ci/e2e-complete.mjs";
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

const workflow = () => parse(readFileSync(".github/workflows/ci.yml", "utf8"));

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

it("wires every shard to one artifact producer and skips browser installs in the image", () => {
  const { jobs } = workflow();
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
  // The build starts at once, beside the look at what changed.
  expect(producer.needs).toBeUndefined();
  expect(producer.if).toBeUndefined();
  expect(producer.steps.filter((s: { run?: string }) => s.run === "node scripts/ci/e2e-builds.mjs build")).toHaveLength(
    1,
  );
  const artifact = producer.steps.find((s: { uses?: string }) => s.uses?.startsWith("actions/upload-artifact"));
  expect(artifact.with.name).toBe("e2e-builds");
  expect(artifact.with.path.trim().split("\n")).toEqual(Object.values(E2E_PROFILES).map((p) => p.outDir));
  expect(jobs.e2e.needs).toContain("e2e-build");
  expect(jobs.e2e.name).toBe("E2E ${{ matrix.shard }}/${{ strategy.job-total }}");
  const [forPull, otherwise] = [...(jobs.e2e.strategy.matrix.shard as string).matchAll(/'(\[[\d,]+\])'/g)].map(
    ([, list]) => JSON.parse(list) as number[],
  );
  expect(jobs.e2e.strategy.matrix.shard).toContain("github.event_name == 'pull_request' &&");
  for (const [list, count] of [
    [forPull, 18],
    [otherwise, 8],
  ] as const)
    expect(list).toEqual(Array.from({ length: count }, (_, i) => i + 1));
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

// The steps' own scripts. Windows' plain `bash` may be WSL's, so there it needs Git Bash.
const inBash = it.skipIf(process.platform === "win32" && !process.env.MSYSTEM);
const bash = (script: string, cwd: string, env: Record<string, string>) =>
  spawnSync("bash", ["-eo", "pipefail", "-c", script], { cwd, encoding: "utf8", env: { ...process.env, ...env } });

it("refuses spec names that a shell or Playwright could read as something else", () => {
  const root = fixture();
  writeFileSync(join(root, "tests/e2e/b.spec.ts"), "");
  const names = ["a --list b.spec.ts", "-g.spec.ts", "a\u00a0b.spec.ts", "a$(id).spec.ts"];
  // Windows has no file of this name.
  if (process.platform !== "win32") names.push("a*.spec.ts");
  for (const bad of names) {
    const file = join(root, "tests/e2e", bad);
    writeFileSync(file, "");
    expect(() => planShards(1, root), bad).toThrow("Spec file names may hold only");
    rmSync(file);
  }
  expect(planShards(1, root)[0].files).toEqual(["b.spec.ts"]);
});

const ran = (file: string, ...statuses: string[]) => ({
  suites: [{ specs: [{ file, tests: [{ results: statuses.map((status) => ({ status })) }] }] }],
});

it("accounts for every planned spec file, apart from those that skip on purpose", () => {
  const plan = ["tests/e2e/a.spec.ts", "tests/e2e/b.spec.ts"];
  const report = (b: object) => ({ suites: [ran("a.spec.ts", "passed"), b] });
  expect(notRun(report(ran("b.spec.ts", "skipped", "passed")), plan, "build")).toEqual([]);
  // Skipped whole, only listed, or not in the report at all.
  for (const b of [ran("b.spec.ts", "skipped"), ran("b.spec.ts"), {}])
    expect(notRun(report(b), plan, "build")).toEqual([plan[1]]);
  expect(notRun({}, SKIPS_WHOLE.build, "build")).toEqual([]);
  expect(notRun({}, ["tests/e2e/csp.spec.ts"], "dev")).toEqual([]);
  expect(notRun({}, ["tests/e2e/csp.spec.ts"], "build")).toEqual(["tests/e2e/csp.spec.ts"]);
  expect(() => notRun({}, plan, "other")).toThrow("target");
  for (const file of Object.values(SKIPS_WHOLE).flat()) expect(existsSync(file), file).toBe(true);
});

inBash("fails a browser shard whose Playwright passes without running every planned file", () => {
  const root = fixture();
  for (const file of ["scripts/e2e-shard.mjs", "scripts/ci/e2e-complete.mjs"]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(file, join(root, file));
  }
  mkdirSync(join(root, "tests/.output"), { recursive: true });
  for (const file of ["a.spec.ts", "b.spec.ts"]) writeFileSync(join(root, "tests/e2e", file), "");
  const { steps } = parse(readFileSync(".github/actions/e2e/action.yml", "utf8")).runs;
  const script = steps.find((s: { name?: string }) => s.name === "Playwright").run;
  const shard = (report: object, code = 0) =>
    bash(
      `pnpm() { printf '[%s]' "$@"; echo "$REPORT" > tests/.output/results.json; return ${code}; }\n${script}`,
      root,
      {
        SHARD: "1",
        TOTAL: "1",
        REPEAT: "1",
        RETRIES: "",
        E2E_TARGET: "build",
        REPORT: JSON.stringify(report),
      },
    );
  const a = ran("a.spec.ts", "passed");
  const good = shard({ suites: [a, ran("b.spec.ts", "passed")] });
  expect(good.status, good.stderr).toBe(0);
  expect(good.stdout).toContain("[test][--repeat-each=1][tests/e2e/a.spec.ts][tests/e2e/b.spec.ts]");
  expect(shard({ suites: [a, ran("b.spec.ts", "skipped")] }).status).toBe(1);
  expect(shard({ suites: [a, ran("b.spec.ts")] }).stderr).toContain("ran no test: tests/e2e/b.spec.ts");
  expect(shard({ suites: [a, ran("b.spec.ts", "passed")] }, 1).status).toBe(1);
  // A bad name stops the step before Playwright starts.
  writeFileSync(join(root, "tests/e2e/a --list b.spec.ts"), "");
  const unsafe = shard({ suites: [a, ran("b.spec.ts", "passed")] });
  expect(unsafe.status).toBe(1);
  expect(unsafe.stdout).not.toContain("[test]");
});

it("takes only documentation that nothing ships or serves for documentation", () => {
  expect(docsOnly(["docs/PLAN.md", "docs/screenshots/a.png", "README.md", "CLAUDE.md", "AGENTS.md"])).toBe(true);
  for (const file of [
    "src/App.tsx",
    "src/ai/prompt.md",
    "skills/livediagrams-full/SKILL.md",
    "deploy/self-host/README.md",
    "docs/tutorials/sample-traffic.yaml",
    "LICENSE",
    "package.json",
    "docs",
    "notdocs/a.md",
  ])
    expect(docsOnly(["docs/PLAN.md", file]), file).toBe(false);
  expect(docsOnly([])).toBe(false);
});

it("runs the browser tests for every document they read", () => {
  const read = readdirSync("tests/e2e", { recursive: true })
    .map((f) => join("tests/e2e", String(f)))
    .filter((f) => f.endsWith(".ts"))
    .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/["'`]((?:\.\/)?docs\/[\w./-]+)/g)].map(([, path]) => path))
    // Written there by hand-run captures, never read.
    .filter((path) => !path.startsWith("docs/screenshots/"));
  expect(read).toContain("docs/tutorials/sample-traffic.yaml");
  for (const path of read) expect(docsOnly([path]), path).toBe(false);
});

/** The `changes` step in a repository of its own: the commit under test on top of its base. */
function changes(event: string, edit: (root: string) => void, { ref = "refs/heads/master", before = "" } = {}) {
  const root = fixture();
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args],
      {
        cwd: root,
        encoding: "utf8",
      },
    ).trim();
  const commit = () => {
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", "x");
  };
  git("init", "-q");
  mkdirSync(join(root, "scripts/ci"), { recursive: true });
  cpSync("scripts/ci/docs-only.mjs", join(root, "scripts/ci/docs-only.mjs"));
  mkdirSync(join(root, "docs"));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "docs/PLAN.md"), "one\n");
  writeFileSync(join(root, "src/code.md"), "the same text in both places\n");
  commit();
  const base = git("rev-parse", "HEAD");
  git("remote", "add", "origin", root);
  edit(root);
  commit();
  const out = join(root, "output");
  const step = workflow().jobs.changes.steps.find((s: { id?: string }) => s.id === "filter");
  const result = bash(step.run, root, {
    EVENT: event,
    REF: ref,
    BEFORE_SHA: before || base,
    GITHUB_OUTPUT: out.replaceAll("\\", "/"),
  });
  return { status: result.status, output: existsSync(out) ? readFileSync(out, "utf8") : "" };
}

inBash("skips the browser tests only for a change known to be documentation alone", () => {
  const prose = (root: string) => writeFileSync(join(root, "docs/PLAN.md"), "two\n");
  const code = (root: string) => (prose(root), writeFileSync(join(root, "src/new.ts"), ""));
  const moved = (root: string) => {
    rmSync(join(root, "src/code.md"));
    writeFileSync(join(root, "docs/code.md"), "the same text in both places\n");
  };
  for (const event of ["pull_request", "push"]) {
    expect(changes(event, prose)).toEqual({ status: 0, output: "docs-only=true\n" });
    for (const edit of [code, moved]) expect(changes(event, edit).output).toBe("docs-only=false\n");
  }
  // Nothing to compare with: a first or forced push, and trial branches, whose earlier push may never have finished.
  expect(changes("push", prose, { before: "0".repeat(40) })).toEqual({ status: 0, output: "docs-only=false\n" });
  expect(changes("push", prose, { ref: "refs/heads/ci/trial" }).output).toBe("docs-only=false\n");
});

/** The required check's verdict for some job results. */
function gate(results: Record<string, string>) {
  const step = workflow().jobs.ci.steps.find((s: { name?: string }) => s.name === "Check results");
  const jobs = ["CHANGES", "CHECKS", "SELF_HOST", "PARITY", "E2E_BUILD", "E2E"];
  const ok = Object.fromEntries(jobs.map((job) => [job, "success"]));
  return bash(step.run, ".", { ...ok, DOCS_ONLY: "false", ...results }).status;
}

inBash("fails the required check when any job it started failed, was cancelled or never ran", () => {
  const docs = { DOCS_ONLY: "true", E2E: "skipped" };
  expect(gate({})).toBe(0);
  expect(gate(docs)).toBe(0);
  for (const result of ["failure", "cancelled", "skipped", ""]) {
    for (const job of ["CHANGES", "CHECKS", "SELF_HOST", "PARITY", "E2E_BUILD"])
      for (const rest of [{}, docs]) expect(gate({ ...rest, [job]: result }), `${job} ${result}`).toBe(1);
    expect(gate({ E2E: result }), `E2E ${result}`).toBe(1);
    if (result !== "skipped") expect(gate({ ...docs, E2E: result })).toBe(1);
  }
  expect(gate({ DOCS_ONLY: "" })).toBe(1);
  expect(gate({ DOCS_ONLY: "", E2E: "skipped" })).toBe(1);
});

it("has the required check wait for every job, and lets no merge replace another's run on master", () => {
  const { concurrency, jobs, permissions } = workflow();
  const needed = new Set<string>(["ci"]);
  for (const name of needed) for (const n of [jobs[name].needs ?? []].flat()) needed.add(n);
  // Only the merged report, made after a failure, isn't waited for.
  expect(Object.keys(jobs).filter((name) => !needed.has(name))).toEqual(["e2e-report"]);
  for (const name of ["ci", "checks"]) expect(jobs[name].if).toBe("always()");
  expect(permissions).toEqual({ contents: "read" });
  // GitHub refuses `queue: max` together with cancelling, so both depend on the branch.
  expect(concurrency).toEqual({
    group: "${{ github.workflow }}-${{ github.ref }}",
    "cancel-in-progress": "${{ github.ref != 'refs/heads/master' }}",
    queue: "${{ github.ref == 'refs/heads/master' && 'max' || 'single' }}",
  });
});

it("gives every unit test file and every cache agreement batch to exactly one job", () => {
  const { unit, coverage, heavy } = workflow().jobs;
  const parts = unit.strategy.matrix.include as { shard: number; args?: string; batches?: string }[];
  const shards = parts.filter((p) => p.args).map((p) => p.args);
  expect(shards).toEqual(shards.map((_, i) => `--shard=${i + 1}/${shards.length}`));
  const batches = parts.flatMap((p) => (p.batches === undefined ? [] : String(p.batches).split(" ")));
  expect(batches.sort()).toEqual(["0", "1", "2", "3", "4"]);
  expect(parts.map((p) => p.shard)).toEqual(parts.map((_, i) => i + 1));
  expect(unit.name).toBe(`Unit coverage \${{ matrix.shard }}/${parts.length}`);
  expect(coverage.steps.find((s: { name?: string }) => s.name === "Merge coverage").run).toMatch(
    new RegExp(` ${parts.length}$`),
  );
  expect(heavy.name).toBe(`Heavy tests \${{ matrix.part }}/${heavy.strategy.matrix.part.length}`);

  const seconds = { a: 100, b: 60, c: 50 };
  expect([1, 2].map((i) => balancedShard(["a", "b", "c", "d"], i, 2, seconds))).toEqual([
    ["a", "d"],
    ["b", "c"],
  ]);
  expect(
    timingsFromLog(
      " ✓  unit  src/a.test.ts (3 tests | 1 skipped) 1600ms\n ✓ heavy src/b.heavy.test.tsx (1 test) 90ms\n ^[[32m✓^[[39m ^[[30m^[[45m heavy ^[[49m^[[39m src/c.heavy.test.ts ^[[2m(^[[22m^[[2m4 tests^[[22m^[[2m)^[[22m^[[33m 6224^[[2mms^[[22m^[[39m",
    ),
  ).toEqual({ "src/a.test.ts": 2, "src/b.heavy.test.tsx": 0, "src/c.heavy.test.ts": 6 });
});
