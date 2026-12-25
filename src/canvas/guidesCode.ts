// Where the smart guides' code is. The canvas fetches it when it is idle; a drag started before that snaps to the grid
// until it is here.
import { loadOnce } from "../lib/lazyLoad";

export type GuidesCode = typeof import("./guideLines");

let code: GuidesCode | undefined;
/** The code, once it is here. */
export const guidesCode = () => code;
export const loadGuidesCode = loadOnce(async () => (code = await import("./guideLines")));
