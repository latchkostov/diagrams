import type { Plugin } from "vite";

// What React Flow ships that this app never runs. It publishes one file per package, so a part nobody imports can only
// be left out line by line. Each edit fails the build when React Flow changes the lines it is about, rather than
// silently shipping them again.
const changed = (what: string) => new Error(`React Flow changed: review ${what} in scripts/react-flow-build.ts`);

/**
 * Advice to developers ("It looks like you've created a new nodeTypes..."), printed in development only. Each message
 * keeps its name, which is what the two it throws say: https://reactflow.dev/error.
 */
export function shortenMessages(system: string): string {
  const table = /^const errorMessages = \{\n((?: {4}error\d{3}: .*,\n)+)\};$/m;
  const names = table.exec(system)?.[1].match(/error\d{3}(?=: )/g);
  if (
    !names?.length ||
    !/^const createDevWarn = .*\n {4}if \(process\.env\.NODE_ENV === 'development'\) \{$/m.test(system)
  )
    throw changed("its messages");
  return system.replace(
    table,
    () => `const errorMessages = Object.fromEntries(${JSON.stringify(names)}.map((name) => [name, () => name]));`,
  );
}

/**
 * The components this app doesn't import (its zoom buttons, its own edges) stay in the bundle because the bundler can't
 * tell that making one has no effect: mark that, and drop the names only React's developer tools show. Of the node and
 * edge types built in, the app draws none; the default ones stay, as React Flow's answer to a type it doesn't know.
 * The line drawn while connecting is the app's own too (src/canvas/ConnectionLine.tsx): without it, it's a straight one.
 */
export function dropUnusedComponents(react: string): string {
  const edits: [what: string, from: RegExp, to: string][] = [
    ["component names", /^\w+\.displayName = '\w+';\n/gm, ""],
    ["memo()", / = memo\(/g, " = /* @__PURE__ */ memo("],
    ["edge factories", / = (create\w+Edge)\(\{/g, " = /* @__PURE__ */ $1({"],
    ["builtinNodeTypes", /(?<=^const builtinNodeTypes = \{\n)(?: {4}\w+: \w+,\n)+(?=\};)/m, "default: DefaultNode,\n"],
    [
      "builtinEdgeTypes",
      /(?<=^const builtinEdgeTypes = \{\n)(?: {4}\w+: \w+,\n)+(?=\};)/m,
      "default: BezierEdgeInternal,\n",
    ],
    [
      "ConnectionLine",
      / {4}switch \(type\) \{\n {8}case ConnectionLineType\.Bezier:\n(?: {8}.*\n)+? {8}default:\n( {12}\[path\] = getStraightPath\(pathParams\);\n) {4}\}\n/,
      "$1",
    ],
  ];
  return edits.reduce((code, [what, from, to]) => {
    const next = code.replace(from, to);
    if (next === code) throw changed(what);
    return next;
  }, react);
}

const SYSTEM = /[/\\]@xyflow[/\\]system[/\\]dist[/\\]esm[/\\]index\.js$/;
const REACT = /[/\\]@xyflow[/\\]react[/\\]dist[/\\]esm[/\\]index\.js$/;

export function reactFlowBuild(): Plugin {
  return {
    name: "react-flow-build",
    apply: "build",
    transform: {
      filter: { id: [SYSTEM, REACT] },
      handler: (code, id) => ({ code: (SYSTEM.test(id) ? shortenMessages : dropUnusedComponents)(code), map: null }),
    },
  };
}
