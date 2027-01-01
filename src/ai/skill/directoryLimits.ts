import { readFileSync } from "node:fs";
import path from "node:path";
import { Script } from "node:vm";
import { listFiles } from "../../../scripts/skill-build";

/** What the plugin directory would refuse in a skill folder (tests only): too many or too large files, long encoded text. */
export function directoryProblems(dir: string): string[] {
  const files = listFiles(dir);
  const problems = files.length > 512 ? [`${files.length} files`] : [];
  for (const file of files) {
    const data = readFileSync(path.join(dir, file));
    if (data.length > 262_144) problems.push(`${file}: ${data.length} bytes`);
    if (/\.(?:woff2|png)$/.test(file)) continue;
    const text = data.toString("utf8");
    if (/[A-Za-z0-9+/=]{1025}/.test(text)) problems.push(`${file}: long encoded text`);
    if (/viewer-\d+\.js$/.test(file))
      try {
        new Script(text);
      } catch (error) {
        problems.push(`${file}: ${String(error)}`);
      }
  }
  return problems;
}
