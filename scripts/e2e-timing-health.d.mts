export function timingHealth(
  tests: { file: string; seconds: number }[],
  profile: {
    measurement?: { firstRun?: string | null; lastRun?: string | null; files?: string[] };
    seconds?: Record<string, number>;
  },
  repeatEach?: number,
): string;
