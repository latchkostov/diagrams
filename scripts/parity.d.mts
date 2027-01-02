export const DEFAULT_PARITY_MEMORY: string;
export function parityMemory(value?: string): string;
export function parityContainerArgs(options: {
  image: string;
  inside: string;
  root?: string;
  env?: Record<string, string | undefined>;
}): string[];
