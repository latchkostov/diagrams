import { getPrivacyFlags } from "../lib/diagramIO";
import { visitChoice } from "./choice";
import { asksNotToTrack } from "./rules";

/** Long enough for Vercel's script to load and send; then the frame goes, and the script with it. */
const FRAME_MS = 30_000;
let counted = false;

/** Whether this visit may be counted now, apart from having told the person. */
export function mayCount(slug: string): boolean {
  const { private: isPrivate, localOnly } = getPrivacyFlags(slug);
  // No outside script runs beside a Private diagram (docs/PRIVACY-AUDIT.md, finding 3).
  return !isPrivate && !localOnly && !asksNotToTrack() && visitChoice.get() !== "off";
}

/** Counts this page load once, in a frame of its own (src/static/visitCount.ts). A blocked frame changes nothing. */
export function countVisit(slug: string): void {
  if (counted || visitChoice.get() !== "told" || !mayCount(slug)) return;
  counted = true;
  const frame = document.createElement("iframe");
  frame.referrerPolicy = "no-referrer";
  frame.hidden = true;
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.dataset.testid = "visit-count";
  frame.src = "/visit-count.html";
  document.body.append(frame);
  setTimeout(() => frame.remove(), FRAME_MS);
}
