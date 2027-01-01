import { BaseSequencer } from "vitest/node";
export function balancedShard(files: string[], index: number, count: number, seconds: Record<string, number>): string[];
export function timingsFromLog(text: string): Record<string, number>;
export default class BalancedSequencer extends BaseSequencer {}
