import type { DiagramFile, Simulation } from "../../model/types";
import { hasCacheRules } from "../../model/caching";
import type {
  CacheLookup,
  NodeCache,
  CacheReadout,
  CacheDetails,
  CacheItemObservation,
  CacheRuleState,
} from "./cacheState";
import type { CompiledRoute } from "../routeMatching";
import type { finishAside, prepareAside } from "./cacheAside";
import { assertScaling, loadScaling, needsScaling, scalingReady } from "../scalingBridge";

export interface CacheRuntime {
  compile(
    table: unknown,
    node: string,
    seed: number,
    scale: number,
    remaining: { value: number },
    rates?: Record<string, { rate: number; fetchMs: number }>,
  ): NodeCache;
  forgetFlight(work: import("../engine/model").Work): void;
  flightKey(rule: string, item: number, refreshId?: number): string;
  flight(
    work: import("../engine/model").Work,
    now: number,
    id: number,
    refresh?: boolean,
  ): import("../engine/model").Work;
  refreshReady(cache: NodeCache, lookup: CacheLookup, now: number, capacity: number): boolean;
  reconfigure(cache: NodeCache, table: unknown): boolean;
  purge(cache: NodeCache, now: number, rule?: string, mode?: "hard" | "soft"): void;
  lookup(
    cache: NodeCache,
    type: string,
    request: CompiledRoute | undefined,
    sync: boolean,
    now: number,
    size: number,
    /** The request's own draws, in place of the rule's stream and credits (EngineOptions.luck). */
    own?: (what: "item" | "turn", rule: string) => number,
  ): CacheLookup;
  start(cache: NodeCache, lookup: CacheLookup, size: number, now?: number): number | undefined;
  settle(cache: NodeCache, lookup: CacheLookup, now: number, size: number, ok: boolean): void;
  read(cache: NodeCache): CacheReadout;
  itemFetches(cache: NodeCache): number;
  observeItem(cache: NodeCache, rule: string, item: number): CacheItemObservation | undefined;
  window(cache: NodeCache, now: number): CacheDetails["window"];
  invalidateSummary(cache: NodeCache): void;
  details(cache: NodeCache, now: number, sinceFault?: CacheDetails["sinceFault"]): CacheDetails;
  updateExpected(cache: NodeCache, rates: Record<string, { rate: number; fetchMs: number }>): void;
  plan(
    diagram: DiagramFile,
    simulation?: Simulation,
  ): Record<string, Record<string, { rate: number; fetchMs: number }>>;
  scale(diagram: DiagramFile, simulation: Simulation, scale: number): number;
  /** Several calls waiting for one fetch of an item (cacheAside.ts). */
  prepareAside: typeof prepareAside;
  finishAside: typeof finishAside;
  /** A rule's state as a checkpoint keeps it. */
  pack(rule: CacheRuleState): PackedRule;
}
/** Tells a packed rule from a live one without the code that packs it (cacheCheckpoint.ts). */
export abstract class PackedRule {
  abstract config: Pick<CacheRuleState, "match" | "types" | "policy" | "popularity">;
  abstract restore(): CacheRuleState;
}

let installed: CacheRuntime | undefined;
export function installCacheRuntime(runtime: CacheRuntime | undefined): void {
  installed = runtime;
}
export function requireCacheRuntime(): CacheRuntime {
  if (!installed) throw new Error("Cache runtime must be loaded before starting this run");
  return installed;
}
export function startingCacheRates(diagram: DiagramFile, simulation?: Simulation) {
  return hasCacheRules(diagram) ? requireCacheRuntime().plan(diagram, simulation) : undefined;
}
type Runs = Parameters<typeof needsScaling>[0];
type Sets = NonNullable<Runs["simulations"]>;
const needsCaches = ({ nodes, simulations = [] }: Runs, chosen: Sets) =>
  !installed && hasCacheRules({ nodes, simulations: [...simulations, ...chosen] });
/** Everything a run can need is here. */
export const runtimesReady = (): boolean => scalingReady() && !!installed;
/** Whether a run of `diagram`, with these simulations, needs the scaling policies or the cache runtime first. */
export const needsRuntimes = (diagram: Runs, simulations: Sets): boolean =>
  needsScaling(diagram, simulations) || needsCaches(diagram, simulations);
/** Refuses, before anything changes, what can't run without them. */
export function assertRuntimes(diagram: Runs, simulations: Sets = []): void {
  assertScaling(diagram, simulations);
  if (needsCaches(diagram, simulations)) requireCacheRuntime();
}
/** What runs of `diagram` need, for browser entry points outside Live (the main-thread Checks fallback): caches, scaling. */
export async function ensureCacheRuntime(diagram: DiagramFile): Promise<void> {
  if (hasCacheRules(diagram) && !installed) await import("./cacheRuntime");
  if (needsScaling(diagram)) await loadScaling();
}
