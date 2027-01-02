// How sure a share is, going by a count. On its own, without the engine: Compare how they run reads it on the main thread.

/**
 * Between what shares the true one may be, going by so many of so many: only in one of a hundred cases it's neither (the
 * Wilson interval). Two shares differ when these don't overlap.
 */
export function shareRange(count: number, total: number): { low: number; high: number } {
  if (!(total > 0)) return { low: 0, high: 1 };
  const z = 2.58 ** 2 / total;
  const share = Math.min(1, count / total);
  const middle = share + z / 2;
  const width = Math.sqrt(z * (share * (1 - share) + z / 4));
  return { low: Math.max(0, (middle - width) / (1 + z)), high: Math.min(1, (middle + width) / (1 + z)) };
}
