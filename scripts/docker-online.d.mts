export function dockerOnline(
  args: string[],
  options?: {
    attempts?: number;
    wait?: (ms: number) => void;
    spawn?: (command: string, args: string[], options: object) => { status: number | null; error?: Error };
  },
): void;
