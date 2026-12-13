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

export function trimTransitionMethods(code: string): string {
  for (const name of UNUSED_METHODS) {
    const imported = `import transition_${name} from "./${name}.js";`;
    const registered = `  ${name}: transition_${name},`;
    // Fail closed when D3 changes this entry, rather than silently keeping half of an adaptation.
    if (!code.includes(imported) || !code.includes(registered))
      throw new Error(`D3 transition entry changed: review the unused ${name} transition registration`);
    code = code.replace(imported, "").replace(registered, "");
  }
  return code;
}

export function panZoomTransitions(): Plugin {
  return {
    name: "pan-zoom-transitions",
    apply: "build",
    transform: {
      filter: { id: TRANSITIONS },
      handler(code) {
        return { code: trimTransitionMethods(code), map: null };
      },
    },
  };
}
