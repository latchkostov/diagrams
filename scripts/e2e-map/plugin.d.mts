import type { Plugin } from "vite";
export function instrument(file: string, code: string): { code: string; map: unknown } | undefined;
export function e2eMapPlugin(): Plugin[];
