import { withCatalogs } from "../i18n/surfaces";
import { loadScaling } from "../sim/scalingBridge";

/** What a run can turn out to need once it's going: the scaling policies, and the cache runtime with its menus. */
export const loadRuntimes = (): Promise<unknown> =>
  Promise.all([loadScaling(), withCatalogs(["simulation"], import("./CacheSession"))]);
