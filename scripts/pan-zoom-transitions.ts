import type { Plugin } from "vite";

// React Flow animates the viewport with D3's custom `tween("zoom", ...)`. Nothing in the app
// operates on DOM descendants, filters, merges or removes elements via transitions. Keep
// selection.transition() and transition.selection() for d3-zoom and the full scheduler.
// Transition.selectChild and selectChildren also depend on select/selectAll and are unused.
const UNUSED_METHODS = [
  "attr",
  "attrTween",
  "style",
  "styleTween",
  "text",
  "textTween",
  "select",
  "selectAll",
  "filter",
  "merge",
  "remove",
] as const;
const TRANSITIONS = /[/\\]d3-transition[/\\]src[/\\]transition[/\\]index\.js$/;

function withoutMethods(code: string, kind: "transition" | "selection", names: readonly string[]): string {
  for (const name of names) {
    const imported = `import ${kind}_${name} from "./${name}.js";`;
    const registered = `  ${name}: ${kind}_${name},`;
    // Fail closed when D3 changes this entry, rather than silently keeping half of an adaptation.
    if (!code.includes(imported) || !code.includes(registered))
      throw new Error(`D3 ${kind} entry changed: review the unused ${name} ${kind} registration`);
    code = code.replace(imported, "").replace(registered, "");
  }
  return code;
}

export const trimTransitionMethods = (code: string) => withoutMethods(code, "transition", UNUSED_METHODS);
export const trimSelectionMethods = (code: string) => withoutMethods(code, "selection", UNUSED_SELECTION_METHODS);

// A selection here is always the one element React Flow pans, zooms or drags: nothing looks up, adds, removes, sorts or
// joins elements with D3, and React draws them.
const SELECTIONS = /[/\\]d3-selection[/\\]src[/\\]selection[/\\]index\.js$/;
export const UNUSED_SELECTION_METHODS = [
  "select",
  "selectAll",
  "selectChild",
  "selectChildren",
  "data",
  "enter",
  "exit",
  "join",
  "merge",
  "order",
  "sort",
  "attr",
  "classed",
  "text",
  "html",
  "raise",
  "lower",
  "append",
  "insert",
  "remove",
  "clone",
  "dispatch",
] as const;

// React Flow interpolates one thing: the view, as d3-zoom passes it, an array of numbers. d3-interpolate's `value` also
// reads colours, dates, strings and objects, and brings d3-color with it for that.
const VALUES = /[/\\]d3-interpolate[/\\]src[/\\]value\.js$/;
const UNUSED_VALUES = [
  'import {color} from "d3-color";',
  'import rgb from "./rgb.js";',
  'import date from "./date.js";',
  'import object from "./object.js";',
  'import string from "./string.js";',
  'import constant from "./constant.js";',
] as const;
const VALUES_USED = ['import {genericArray} from "./array.js";', 'import number from "./number.js";'] as const;

export function trimInterpolatedValues(code: string): string {
  for (const line of [...UNUSED_VALUES, ...VALUES_USED])
    if (!code.includes(line)) throw new Error(`D3 value interpolation changed: review ${line}`);
  return [
    ...VALUES_USED,
    "export default function(a, b) {",
    '  if (typeof b !== "number" && !Array.isArray(b)) throw new TypeError("Only numbers are interpolated here");',
    '  return (typeof b === "number" ? number : genericArray)(a, b);',
    "}",
  ].join("\n");
}

export function panZoomTransitions(): Plugin {
  return {
    name: "pan-zoom-transitions",
    apply: "build",
    transform: {
      filter: { id: [TRANSITIONS, SELECTIONS, VALUES] },
      handler(code, id) {
        const trim = VALUES.test(id)
          ? trimInterpolatedValues
          : SELECTIONS.test(id)
            ? trimSelectionMethods
            : trimTransitionMethods;
        return { code: trim(code), map: null };
      },
    },
  };
}
