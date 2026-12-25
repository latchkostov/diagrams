// Where the layouts' code is. The canvas fetches it when it is idle; a command pressed before that waits for it
// (layoutWhenMeasured in transactions.ts).
import { loadOnce } from "../lib/lazyLoad";

export type LayoutCode = typeof import("./layouts");

let code: LayoutCode | undefined;
/** The code, once it is here. */
export const layoutCode = () => code;
export const loadLayoutCode = loadOnce(async () => (code = await import("./layouts")));
