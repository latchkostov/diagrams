export interface Hunk {
  start: number;
  count: number;
  now: number;
  removed: string[];
  added: string[];
}
export interface FileDiff {
  path: string;
  before: boolean;
  after: boolean;
  hunks: Hunk[];
  /** This side's whole text, for styles and messages. */
  text?: string;
}
export interface MapEntry {
  load: number;
  functions: [from: number, to: number, set: number][];
  statements: [from: number, to: number, kind: string, set: number][];
}
export interface E2eMap {
  version: number;
  commit: string;
  specs: string[];
  incomplete: string[];
  sets: string[];
  files: Record<string, MapEntry>;
  classes: Record<string, number>;
  messages: Record<string, number>;
  reads: Record<string, number[]>;
}
export interface Evidence {
  root: string;
  changed: string[];
  diff?: FileDiff[];
  before?: (file: string) => string;
  added?: Set<string>;
}
export interface Chosen {
  spec: string;
  why: string;
}
export type Choice =
  | { scope: "none" | "full" | "tested"; reason: string }
  | { scope: "partial"; specs: Chosen[]; seconds: number; of: number; map?: string };
export const CORE: string[];
export const MASTER_SHARDS: number;
export const MAX_SHARDS: number;
export const MAX_AGE_DAYS: number;
export function isSpec(file: string): boolean;
export function parseDiff(text: string): FileDiff[];
export function touchedSets(entry: MapEntry, file: Pick<FileDiff, "hunks">): Set<number>;
export function docsOnly(files: string[]): boolean;
export function importClosure(root: string, entry: string): Set<string>;
export function specFiles(root: string): string[];
export function messageKeysAt(text: string, lines: number[]): Set<string>;
export function selectorsAt(text: string, lines: number[]): Set<string>;
export function shardCount(seconds: number, files: number): number;
export function reach(
  input: Evidence & { map: E2eMap },
): { all: string } | { all?: undefined; reached: Map<string, { size: number; why: string }> };
export function choose(
  input: Evidence & {
    full?: string;
    map?: E2eMap;
    mapProblem?: string;
    seconds: (files: string[]) => number;
  },
): Choice;
