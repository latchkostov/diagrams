import type { E2eMap } from "../ci/e2e-select.mjs";
export function readReports(dir: string): {
  hits: Map<string, Map<string, Set<number>>>;
  reads: Map<string, Set<string>>;
  incomplete: Set<string>;
  finished: Set<string>;
};
export function buildMap(input: {
  root: string;
  commit: string;
  specs: string[];
  hits: Map<string, Map<string, Set<number>>>;
  reads?: Map<string, Set<string>>;
  incomplete?: Set<string>;
}): E2eMap;
