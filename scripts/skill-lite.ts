// The directory channel is derived from the full skill's knowledge, never maintained as a second copy.
import { readFileSync } from "node:fs";
import path from "node:path";
import { catalog } from "../src/stencils/catalog";
import { SKILL_DIR, fillRegions } from "./skill-gen";

export const LITE_DIR = "skills/livediagrams";
export const LITE_DESCRIPTION =
  "Draw architecture and event-driven system diagrams with live message-flow simulations as editable .diagram.json files.";

export function liteRegion(source: string, name: string): string {
  const begin = `<!-- BEGIN lite:${name} -->`;
  const end = `<!-- END lite:${name} -->`;
  const start = source.indexOf(begin);
  const stop = source.indexOf(end);
  if (
    start < 0 ||
    stop < start + begin.length ||
    source.indexOf(begin, start + begin.length) !== -1 ||
    source.indexOf(end, stop + end.length) !== -1
  )
    throw new Error(`Expected one ordered lite:${name} region in the full SKILL.md`);
  return source.slice(start + begin.length, stop).trim() + "\n";
}

// The directory skill needs exact ids and roles, without the full search index or validator schema.
function liteStencils(): string {
  const roles = new Map<string, string[]>();
  for (const { id, simRole } of catalog) {
    const ids = roles.get(simRole) ?? [];
    ids.push(id);
    roles.set(simRole, ids);
  }
  const lines = [
    "# Stencils by simulation role",
    "",
    "Use an exact id for each node's `stencil`. If none fits, choose a `generic.*` id and describe the component",
    "in its label. See [simulation.md](simulation.md) for how each role handles traffic.",
  ];
  for (const [role, ids] of roles) {
    lines.push(
      "",
      `## ${role}`,
      "",
      ids
        .sort()
        .map((id) => `\`${id}\``)
        .join(", "),
    );
  }
  return lines.join("\n") + "\n";
}

export function generateLiteFiles(root: string): Record<string, string> {
  const read = (name: string) => readFileSync(path.join(root, SKILL_DIR, name), "utf8").replace(/\r\n/g, "\n");
  const full = read("SKILL.md");
  const plan = liteRegion(full, "plan");
  const rules = liteRegion(full, "rules").replace(
    "After large changes, run `layout.mjs --force` to\n  lay out everything again.",
    "Leave existing positions unchanged unless the user asks for a new layout.",
  );
  const skill = `---
name: livediagrams
description: ${LITE_DESCRIPTION} Use when the user wants to diagram, draw, sketch or visualize a system architecture, an event-driven or messaging flow, a data pipeline, microservices or any distributed system, including a live message-flow simulation of traffic, outages, retries and dead-letter queues. Needs no browser, account, API key or upload.
license: MIT
---

# Live Diagrams

Turn a system description into an editable \`.diagram.json\` file for Live Diagrams.

## Workflow

1. **Protect private systems.** For work, employer, team, client or customer systems, or internal names,
   hosts, accounts or clusters, set \`"private": true\`. Never upload or make a share link for a Private
   diagram, even by hand. Never include secrets, credentials or personal data.
${plan}
5. **Check by hand.** Use the format, stencil and simulation references above to verify unique ids,
   endpoints, boundary membership, stencil ids, model revisions, properties and limits. Fix errors.
   Positions are optional. The app lays out missing positions on open. Supplied coordinates must be numbers.
6. **Return the diagram file.** Say where it is and that anyone with it can read and edit it.
   Open it in Live Diagrams with **File > Open…**. The browser reads it locally without uploading it.

## Other outputs

Only return the editable diagram. For images or offline HTML, explain how to use **Export** in the app.
For work diagrams, offer **Require a password** for HTML. The user enters it in the app and sends it
separately. It cannot be recovered. Never ask for or store passwords.
For explicitly requested public links to non-private diagrams, explain **File > Share…**.
Anyone with the link can open it unless it requires a password. Never fabricate an export or link.

${rules}`;
  const manifest = JSON.parse(read(".claude-plugin/plugin.json")) as Record<string, unknown>;
  // Keep the directory bundle text-only. The listing icon belongs in the portal.
  delete manifest.icon;
  Object.assign(manifest, {
    name: "livediagrams",
    displayName: "Live Diagrams",
    version: "1.1.0",
    description: LITE_DESCRIPTION,
    documentationUrl: "https://github.com/latchkostov/diagrams/tree/master/skills/livediagrams#readme",
  });
  const format = fillRegions(read("reference/format.md"), "reference/format.md")
    .split("## Share links")[0]
    .trimEnd()
    .replace("# The diagrams/v1 file format", "# Diagram file format")
    .replace(/; schemas are at\n[^\n]+/, ".")
    .replace(
      "it (`scripts/share-link.mjs` refuses) and don't upload it anywhere; hand the user the file or an Interactive HTML\n  file (`scripts/export-html.mjs`, see [outputs.md](outputs.md)).",
      "it or upload it anywhere. Return the diagram file.",
    )
    .replace("`validate.mjs` rejects unknown ids.", "Check every id against the stencil reference.")
    .replace("Leave them out and run `scripts/layout.mjs`.", "Leave them out for the app to lay out on open.")
    .replace("Run `layout.mjs` to position this diagram;", "Open this diagram in the app to position it.")
    .replaceAll("`layout.mjs`", "The app's automatic layout");
  return {
    ".claude-plugin/plugin.json": JSON.stringify(manifest, null, 2) + "\n",
    "SKILL.md": skill.replace(/\bnode /g, "component "),
    "README.md": `# Live Diagrams

${LITE_DESCRIPTION}

Try asking “Draw an order pipeline with a Kafka topic. Show what happens to the backlog when the
billing worker goes offline for 30 seconds and then recovers.”

Open the resulting file in Live Diagrams using **File > Open…**. The app fills in missing positions.
Select **Live** to play the simulation. Use **Export** for an image or offline HTML.

The plugin uses no scripts, connectors or background services. It requires no account or API key.
The browser reads your diagram locally. Anyone with the file can read and edit it. Work diagrams
are marked Private. Keep credentials and personal data out of diagrams and support requests.
Your agent platform handles conversations and files under its own policies.

For adults documenting system architectures. Licensed under MIT. See [LICENSE.md](LICENSE.md).
`,
    "reference/format.md": format + "\n",
    "reference/simulation.md": fillRegions(read("reference/simulation.md"), "reference/simulation.md")
      .replace(
        "`validate.mjs` suggests a value when one is\n  needed",
        "Choose a scale that keeps traffic within the limits",
      )
      .replace("open the link and press", "open the diagram file and press"),
    "reference/stencils.md": liteStencils(),
    "LICENSE.md": readFileSync(path.join(root, "LICENSE"), "utf8"),
  };
}
