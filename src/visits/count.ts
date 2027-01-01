import { visitChoice } from "./choice";
import { asksNotToTrack, COUNT_PATH } from "./rules";

/** The frame removes itself once the count is sent (src/static/visitCount.ts). This is for when it never is. */
const FRAME_MS = 30_000;
let counted = false;
let frame: HTMLIFrameElement | undefined;

/** Counts this page load once, in a frame of its own (src/static/visitCount.ts). A blocked frame changes nothing. */
export function countVisit(): void {
  if (counted || visitChoice.get() !== "told" || asksNotToTrack()) return;
  counted = true;
  const el = document.createElement("iframe");
  el.referrerPolicy = "no-referrer";
  el.hidden = true;
  el.tabIndex = -1;
  el.setAttribute("aria-hidden", "true");
  el.dataset.testid = "visit-count";
  el.src = COUNT_PATH;
  document.body.append(el);
  frame = el;
  setTimeout(stopCounting, FRAME_MS);
}

/** Takes the frame away, and Vercel's script with it, sent or not: none of it stays beside a Private diagram. */
export function stopCounting(): void {
  frame?.remove();
  frame = undefined;
}
