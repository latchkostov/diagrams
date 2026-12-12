import type { Plugin } from "vite";

// React Flow animates the viewport with D3's custom `tween("zoom", ...)`. Nothing in the app
// animates DOM attributes, styles or text through D3. Their prototype registrations otherwise
// retain unused DOM interpolation routines in the first canvas download. The viewport's own
// generic/zoom interpolators and the transition scheduler are unchanged.
const DOM_TWEENS = ["attr", "attrTween", "style", "styleTween", "text", "textTween"] as const;
const TRANSITIONS = /[/\\]d3-transition[/\\]src[/\\]transition[/\\]index\.js$/;

export function trimDomTweens(code: string): string {
  for (const name of DOM_TWEENS) {
    const imported = `import transition_${name} from "./${name}.js";`;
    const registered = `  ${name}: transition_${name},`;
    // Fail closed when D3 changes this entry, rather than silently keeping half of an adaptation.
    if (!code.includes(imported) || !code.includes(registered))
      throw new Error(`D3 transition entry changed: review the unused ${name} tween registration`);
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
        return { code: trimDomTweens(code), map: null };
      },
    },
  };
}
