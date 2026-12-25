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

type Edit = [what: string, from: RegExp, to: string];
/** Makes each edit, or stops the build where one no longer finds its lines. */
const apply = (code: string, edits: readonly Edit[]) =>
  edits.reduce((source, [what, from, to]) => {
    const next = source.replace(from, to);
    if (next === source) throw changed(what);
    return next;
  }, code);

/** Growing a parent around its children: the app's boundaries aren't React Flow parents (src/editor/boundaryFit.ts). */
export function dropParentGrowth(system: string): string {
  return apply(system, [
    [
      "handleExpandParent",
      /^function handleExpandParent\(.*\) \{\n(?:(?: .*)?\n)+?\}\n/m,
      "function handleExpandParent() {\n    throw new Error('expandParent is left out: scripts/react-flow-build.ts');\n}\n",
    ],
  ]);
}

/**
 * What the app never asks of `useReactFlow()`. It reads and changes the diagram through its editor, and moves the view
 * only through the camera (src/canvas/camera). src/lib/reactFlowBuild.test.ts checks that no code of ours names them.
 */
export const UNUSED_FLOW_METHODS = [
  "addNodes",
  "addEdges",
  "toObject",
  "getIntersectingNodes",
  "isNodeIntersecting",
  "updateNodeData",
  "updateEdge",
  "updateEdgeData",
  "getNodesBounds",
  "getHandleConnections",
  "getNodeConnections",
  "zoomIn",
  "zoomOut",
  "zoomTo",
  "setCenter",
  "fitBounds",
  "flowToScreenPosition",
] as const;

/** Props and hooks of what is left out below. The same test checks that the app uses none of them. */
export const UNUSED_FLOW_PROPS = [
  "onReconnect",
  "onSelectionChange",
  "useOnSelectionChange",
  "defaultMarkerColor",
  "defaultEdgeOptions",
  "expandParent",
] as const;

/**
 * What React Flow exports that needs one of the above or is drawn without its parts: its zoom buttons (`zoomIn`), its
 * edges (their arrowheads, labels and reconnect handles). Importing one would fail only when it is used, so the same
 * test refuses the import.
 */
export const UNUSED_FLOW_COMPONENTS = [
  "Controls",
  "ControlButton",
  "BaseEdge",
  "BezierEdge",
  "SimpleBezierEdge",
  "SmoothStepEdge",
  "StepEdge",
  "StraightEdge",
  "EdgeText",
] as const;

/**
 * The components this app doesn't import (its zoom buttons, its own edges) stay in the bundle because the bundler can't
 * tell that making one has no effect: mark that, and drop the names only React's developer tools show. Of the node and
 * edge types built in, the app draws none. The default node stays, as React Flow's answer to a type it doesn't know; an
 * edge is always one of the app's own (`toFlow`), so for one of an unknown type nothing is drawn.
 * The line drawn while connecting is the app's own too (src/canvas/ConnectionLine.tsx): without it, it's a straight one.
 * So are the handles that reconnect an edge (src/canvas/edges/EdgeEnds.tsx) and the arrowheads.
 */
export function dropUnusedComponents(react: string): string {
  return apply(react, [
    ["component names", /^\w+\.displayName = '\w+';\n/gm, ""],
    ["memo()", / = memo\(/g, " = /* @__PURE__ */ memo("],
    ["edge factories", / = (create\w+Edge)\(\{/g, " = /* @__PURE__ */ $1({"],
    ["builtinNodeTypes", /(?<=^const builtinNodeTypes = \{\n)(?: {4}\w+: \w+,\n)+(?=\};)/m, "default: DefaultNode,\n"],
    ["builtinEdgeTypes", /(?<=^const builtinEdgeTypes = \{\n)(?: {4}\w+: \w+,\n)+(?=\};)/m, "default: () => null,\n"],
    [
      "ConnectionLine",
      / {4}switch \(type\) \{\n {8}case ConnectionLineType\.Bezier:\n(?: {8}.*\n)+? {8}default:\n( {12}\[path\] = getStraightPath\(pathParams\);\n) {4}\}\n/,
      "$1",
    ],
    ["EdgeUpdateAnchors", /, isReconnectable && \(jsx\(EdgeUpdateAnchors, \{[^{}]*\}\)\)(?=\])/, ""],
    ["MarkerDefinitions", /jsx\(MarkerDefinitions\$1, \{[^{}]*\}\), /, ""],
    ["SelectionListener", /jsx\(SelectionListener, \{[^{}]*\}\), /, ""],
    // A property of the object a hook returns, at its indentation: its line, the lines inside it and its closing one.
    ...UNUSED_FLOW_METHODS.map((name): Edit => [
      name,
      new RegExp(`^ {12}${name}(?:: .*|,)\\n(?: {13,}.*\\n)*(?: {12}\\}.*\\n)?`, "m"),
      "",
    ]),
  ]);
}

const SYSTEM = /[/\\]@xyflow[/\\]system[/\\]dist[/\\]esm[/\\]index\.js$/;
const REACT = /[/\\]@xyflow[/\\]react[/\\]dist[/\\]esm[/\\]index\.js$/;

export function reactFlowBuild(): Plugin {
  return {
    name: "react-flow-build",
    apply: "build",
    transform: {
      filter: { id: [SYSTEM, REACT] },
      handler: (code, id) => ({
        code: SYSTEM.test(id) ? dropParentGrowth(shortenMessages(code)) : dropUnusedComponents(code),
        map: null,
      }),
    },
  };
}
