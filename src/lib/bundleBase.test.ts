import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, expect, it, onTestFinished, vi } from "vitest";
import { bundleBase } from "../../scripts/bench/bundle-base.mjs";
import { pnpmCommand } from "../../scripts/gate/commands.mjs";
import { removalOptions } from "../../scripts/test-temp.mjs";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" }).trim();

function installAndCommit(cwd: string, version: number) {
  const [bin, args] = pnpmCommand(["install", "--frozen-lockfile=false"]);
  writeFileSync(
    path.join(cwd, "package.json"),
    JSON.stringify({
      name: "bundle-fixture",
      private: true,
      type: "module",
      dependencies: { "resolution-probe": `file:./fixtures/v${version}` },
    }),
  );
  execFileSync(bin, args, { cwd, stdio: "pipe" });
  git(cwd, "add", ".");
  git(cwd, "-c", "maintenance.auto=false", "commit", "-m", "fixture");
}

/** Real pnpm resolutions from two local packages: no registry, external checkout or app build. */
function prepare(directory: string) {
  const unchanged = path.join(directory, "v1");
  mkdirSync(unchanged);
  const write = (name: string, data: string) => {
    mkdirSync(path.dirname(path.join(unchanged, name)), { recursive: true });
    writeFileSync(path.join(unchanged, name), data);
  };
  git(unchanged, "init", "--template=", "-b", "feature");
  git(unchanged, "config", "user.name", "Bundle fixture");
  git(unchanged, "config", "user.email", "bundle@example.invalid");
  git(unchanged, "config", "commit.gpgsign", "false");
  git(unchanged, "config", "core.autocrlf", "false");
  write(".gitignore", "node_modules/\n");
  write("pnpm-workspace.yaml", "packages: []\n");
  for (const version of [1, 2]) {
    write(
      `fixtures/v${version}/package.json`,
      JSON.stringify({ name: "resolution-probe", version: `${version}.0.0`, main: "index.cjs" }),
    );
    write(`fixtures/v${version}/index.cjs`, `module.exports = ${version};\n`);
  }
  write(
    "scripts/bench/bundle.mjs",
    `
    import value from "resolution-probe";
    import fs from "node:fs";
    import path from "node:path";
    const parts = path.join(process.env.BENCH_OUT, "parts");
    fs.mkdirSync(parts, {recursive:true});
    fs.writeFileSync(path.join(parts, "build-bundle.json"), JSON.stringify({metrics:[{value}]}));
  `,
  );

  installAndCommit(unchanged, 1);
  const base = git(unchanged, "rev-parse", "HEAD");
  git(unchanged, "branch", "baseline");
  return { unchanged, changed: path.join(directory, "v2"), base };
}

let directory: string;
let inputs: ReturnType<typeof prepare>;

beforeAll(() => {
  directory = mkdtempSync(path.join(tmpdir(), "diagrams-bundle-base-"));
  inputs = prepare(directory);
});

// Keep each real install in its own setup step under the existing hook deadline.
beforeAll(() => {
  const { unchanged, changed } = inputs;
  // Copy the fixture and its Git history, skipping pnpm's absolute Windows junctions.
  cpSync(unchanged, changed, { recursive: true, filter: (src) => path.basename(src) !== "node_modules" });
  installAndCommit(changed, 2);
});

afterAll(() => {
  if (directory) rmSync(directory, removalOptions);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function fixture(lock: "unchanged" | "changed") {
  const scratch = mkdtempSync(path.join(directory, "case-"));
  onTestFinished(() => rmSync(scratch, removalOptions));
  vi.stubEnv("BENCH_BASE_REF", "baseline");
  vi.stubEnv("BENCH_BASELINE_ONLY", "0");
  const probe = (name: string, code: string) => {
    const file = path.join(scratch, name);
    writeFileSync(file, code);
    vi.stubEnv("npm_execpath", file);
  };
  return { root: inputs[lock], base: inputs.base, out: path.join(scratch, "bench"), scratch, probe };
}

it("builds a changed-lock baseline with its own resolutions and reuses its immutable install", () => {
  const f = fixture("changed");
  const baseLock = readFileSync(path.join(inputs.unchanged, "pnpm-lock.yaml"));
  expect(readFileSync(path.join(f.root, "pnpm-lock.yaml")).equals(baseLock)).toBe(false);
  // Count installs without mocking pnpm's resolution: the shim delegates to the installed CLI.
  const [bin, prefix] = pnpmCommand([]);
  const installs = path.join(f.scratch, "installs.txt");
  f.probe(
    "pnpm-probe.cjs",
    `
    const fs = require("node:fs"), {spawnSync} = require("node:child_process");
    fs.appendFileSync(${JSON.stringify(installs)}, "install\\n");
    const result = spawnSync(${JSON.stringify(bin)}, [...${JSON.stringify(prefix)}, ...process.argv.slice(2)], {stdio:"inherit"});
    process.exit(result.status ?? 1);
  `,
  );
  expect(bundleBase(f.out, f.root)).toEqual({ sha: f.base, metrics: [{ value: 1 }] });
  const dir = path.join(f.out, "merge-base-own-deps", f.base);
  const modules = realpathSync(path.join(dir, "node_modules"));
  expect(modules).not.toBe(realpathSync(path.join(f.root, "node_modules")));
  expect(readFileSync(path.join(modules, "..", "pnpm-lock.yaml")).equals(baseLock)).toBe(true);
  const marker = readFileSync(path.join(modules, "..", ".complete"), "utf8");
  expect(marker).toMatch(/^[a-f0-9]{64}$/);
  // Force a new measurement from a fresh archive, retaining only the dependency cache.
  rmSync(dir, removalOptions);
  expect(bundleBase(f.out, f.root)).toEqual({ sha: f.base, metrics: [{ value: 1 }] });
  expect(realpathSync(path.join(dir, "node_modules"))).toBe(modules);
  expect(readFileSync(installs, "utf8")).toBe("install\n");
});

it("does no install when the base and HEAD lockfiles are identical", () => {
  const f = fixture("unchanged");
  f.probe("pnpm-forbidden.cjs", 'throw new Error("Unchanged-lock benchmark must not install");');
  expect(bundleBase(f.out, f.root)).toEqual({ sha: f.base, metrics: [{ value: 1 }] });
  expect(realpathSync(path.join(f.out, "merge-base-own-deps", f.base, "node_modules"))).toBe(
    realpathSync(path.join(f.root, "node_modules")),
  );
});

it("refuses a failed frozen install and retries without publishing incomplete dependencies", () => {
  const f = fixture("changed");
  const entry = process.env.npm_execpath;
  f.probe("pnpm-failed.cjs", "process.exit(9);");
  expect(() => bundleBase(f.out, f.root)).toThrow("Merge-base dependency install failed (9)");
  const modules = path.join(f.out, "merge-base-own-deps", f.base, "node_modules");
  expect(existsSync(modules)).toBe(false);
  vi.stubEnv("npm_execpath", entry);
  expect(bundleBase(f.out, f.root)).toEqual({ sha: f.base, metrics: [{ value: 1 }] });
});
