import type { Choice, E2eMap } from "./e2e-select.mjs";
export function fetchMap(
  root: string,
  gh?: (args: string[]) => string,
  now?: number,
): { map?: E2eMap; problem?: string };
export function decide(
  root: string,
  base: string,
  options?: { full?: string; getMap?: typeof fetchMap },
): Choice & { changed: string[] };
export function summary(choice: Choice): string;
export function outputs(choice: Choice, root: string, most?: number): { scope: string; specs: string; shards: string };
