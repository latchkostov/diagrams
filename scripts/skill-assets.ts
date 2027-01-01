// Serves the agent skill (skills/livediagrams-full/) from the site: every file under /skill/ (so
// /skill/SKILL.md and its relative links work) and the whole folder as /livediagrams-skill.zip, the
// upload format for Claude apps and a manual install for any agent. Emitted as separate assets, so the
// app bundle doesn't grow. In dev, the same paths are served from the folder.
//
// The committed folder is a release snapshot for Claude Code's marketplace, which installs from git. The site builds
// the skill fresh instead (the sources in src/ai/skill/files/, the generated files and the current viewer), so the
// folder and the zip people download always match the app.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { zipSkill } from "./skill-zip";
import { zipSkillInWorker } from "./skill-zip-worker";
export { zipSkill } from "./skill-zip";
import type { ServerResponse } from "node:http";
import { runnerImport, type Plugin } from "vite";
import {
  isReleased,
  REGION_FILES,
  releasedFiles,
  shippedFile,
  SKILL_DIR,
  SKILL_SOURCE,
  type ReleaseFile,
} from "./skill-viewer";

export const SKILL_NAME = "livediagrams";
export const SKILL_ZIP = "livediagrams-skill.zip";
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
/** The committed release snapshot. */
const SKILL_ROOT = path.join(REPO_ROOT, SKILL_DIR);
const SOURCE_ROOT = path.join(REPO_ROOT, SKILL_SOURCE);

export interface SkillFile {
  /** Path inside the skill folder, with forward slashes. */
  name: string;
  data: Buffer;
}

/** Download only the skill payload, sorted; plugin listing files stay in the git installation. */
export function readSkill(dir = SKILL_ROOT): SkillFile[] {
  const out: SkillFile[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (e.name.startsWith(".")) continue;
      const name = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(name);
      else if (e.isFile()) out.push({ name, data: readFileSync(path.join(dir, name)) });
    }
  };
  out.push({ name: "SKILL.md", data: readFileSync(path.join(dir, "SKILL.md")) });
  walk("reference");
  walk("scripts");
  return out.sort(byName);
}

/** The hand-written files, as they ship. */
const readSources = (): SkillFile[] =>
  readSkill(SOURCE_ROOT).flatMap(({ name, data }) => {
    const shipped = shippedFile(name, data);
    return shipped ? [{ name, data: shipped }] : [];
  });

/** The skill but for its viewer: the sources with the generated files over them. */
async function freshBase(): Promise<SkillFile[]> {
  // Loaded on demand: it pulls in the app's catalog, schemas and validators, which the config itself doesn't need.
  const { module } = await runnerImport<typeof import("./skill-gen")>(path.join(REPO_ROOT, "scripts/skill-gen.ts"), {
    root: REPO_ROOT,
    configFile: false,
    logLevel: "error",
  });
  return overlay(readSources(), await module.generateSkillFiles(REPO_ROOT));
}

const byName = (a: SkillFile, b: SkillFile) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** `files` with `generated` added, or in place of a file of the same name. */
export const overlay = (files: SkillFile[], generated: Readonly<Record<string, ReleaseFile>>): SkillFile[] =>
  [
    ...files.filter((f) => !Object.hasOwn(generated, f.name)),
    ...Object.entries(generated).map(([name, data]) => ({ name, data: Buffer.from(data) })),
  ].sort(byName);

/** Replace the whole generated asset set; chunk counts can change between releases. */
export function withFresh(files: SkillFile[], fresh: Readonly<Record<string, ReleaseFile>>): SkillFile[] {
  for (const name of Object.keys(fresh))
    if (!isReleased(name)) throw new Error(`skill-assets: the skill has no ${name} to refresh.`);
  return overlay(
    files.filter((f) => !isReleased(f.name)),
    fresh,
  );
}

const TYPES: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".zip": "application/zip",
};

/**
 * `viewerTemplate`: the current Interactive HTML template (the interactive viewer plugin's); the skill is then built
 * fresh around it. Without it, the committed folder is served as it is. `base`: the skill without its viewer.
 */
export function skillAssetsPlugin(
  viewerTemplate?: () => Promise<string>,
  base: () => Promise<SkillFile[]> = freshBase,
): Plugin {
  const current = async () => {
    if (!viewerTemplate) return readSkill();
    const [files, template] = await Promise.all([base(), viewerTemplate()]);
    return withFresh(files, releasedFiles(REPO_ROOT, template));
  };
  /** Hand-written files, which need no build. */
  const authored = () => (viewerTemplate ? readSources().filter((f) => !REGION_FILES.includes(f.name)) : readSkill());
  return {
    name: "skill-assets",
    async generateBundle() {
      const files = await current();
      for (const f of files) this.emitFile({ type: "asset", fileName: `skill/${f.name}`, source: f.data });
      this.emitFile({ type: "asset", fileName: SKILL_ZIP, source: await zipSkill(files) });
    },
    configureServer(server) {
      // Cached between requests, and dropped on any change in the project (a skill file, an icon, or the viewer's
      // sources, which also rebuild its template). Ordinary skill files never wait for the viewer.
      const compression = new AbortController();
      server.httpServer?.once("close", () => compression.abort());
      let folder: SkillFile[] | undefined;
      let withViewer: Promise<SkillFile[]> | undefined;
      let zip: Promise<Buffer> | undefined;
      server.watcher.on("all", () => {
        folder = undefined;
        withViewer = undefined;
        zip = undefined;
      });
      const viewerFiles = () => {
        if (!withViewer) {
          const pending = current();
          withViewer = pending;
          void pending.catch(() => {
            if (withViewer === pending) withViewer = undefined;
          });
        }
        return withViewer;
      };
      // Only an explicit ZIP download pays for compression; viewer/file requests share just the fresh files.
      const skillZip = () => {
        if (!zip) {
          // Dev serves the same files with ordinary DEFLATE. Production's size search belongs to the build;
          // repeating that search on demand competes with the editor and browser workers for CPU.
          const pending = viewerFiles().then((files) => zipSkillInWorker(files, compression.signal, false));
          zip = pending;
          void pending.catch(() => {
            if (zip === pending) zip = undefined;
          });
        }
        return zip;
      };
      const send = (res: ServerResponse, url: string, body: Buffer) => {
        res.setHeader("Content-Type", TYPES[path.extname(url)] ?? "text/plain; charset=utf-8");
        res.end(body);
      };
      server.middlewares.use((req, res, next) => {
        const url = decodeURIComponent((req.url ?? "").split(/[?#]/)[0]);
        // The install page (public/skill/index.html) at /skill/, as static hosts and `vite preview` serve it.
        if (url === "/skill") {
          res.writeHead(302, { Location: "/skill/" });
          return res.end();
        }
        if (url === "/skill/") {
          req.url = "/skill/index.html";
          return next();
        }
        if (url === `/${SKILL_ZIP}`) return void skillZip().then((body) => send(res, url, body), next);
        if (!url.startsWith("/skill/")) return next();
        const body = (folder ??= authored()).find((f) => `/skill/${f.name}` === url)?.data;
        if (body) return send(res, url, body);
        if (!/^\/skill\/(?:reference|scripts)\//.test(url)) return next();
        return void viewerFiles().then((files) => {
          const built = files.find((f) => `/skill/${f.name}` === url)?.data;
          return built ? send(res, url, built) : next();
        }, next);
      });
    },
  };
}
