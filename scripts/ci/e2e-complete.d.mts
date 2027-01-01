interface Suite {
  specs?: { file: string; tests: { results: { status: string }[] }[] }[];
  suites?: Suite[];
}
export const SKIPS_WHOLE: Record<"build" | "dev", string[]>;
export function notRun(report: { suites?: Suite[] }, planned: string[], target: string): string[];
