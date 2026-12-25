import { avoidedBars, toastBottom } from "../interop/ui/toastStack";

/** Keeps the notice above the bars it would cover. Decoration: the notice reads the same without it. */
export function placeCopyNotice(node: HTMLElement): () => void {
  const place = () => {
    // Measure before opting into avoidance, so the notice never stacks above itself.
    node.removeAttribute("data-toast-avoid");
    const area = node.parentElement!.getBoundingClientRect();
    const rect = node.getBoundingClientRect();
    const bottom = toastBottom(rect, avoidedBars(), window.innerHeight);
    node.style.bottom = `${bottom - (window.innerHeight - area.bottom)}px`;
    node.setAttribute("data-toast-avoid", "");
  };
  place();
  const timer = setInterval(place, 250);
  window.addEventListener("resize", place);
  return () => {
    clearInterval(timer);
    window.removeEventListener("resize", place);
  };
}
