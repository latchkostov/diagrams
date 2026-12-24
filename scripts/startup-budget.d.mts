export const STARTUP_BUDGET: number;
export type StartupSize = { file: string; gzip: number };
export function startupFiles(html: string): string[];
export function startupSizes(outDir: string): StartupSize[];
export function checkStartupSizes(sizes: StartupSize[]): number;
