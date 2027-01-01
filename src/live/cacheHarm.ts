/** The same harm test for the live callout and Checks' Cold cache probe. */
export const cacheHarmed = (backlog: number, previousBacklog: number, p95: number, previousP95: number) =>
  backlog > previousBacklog || (previousP95 > 0 && p95 > 2 * previousP95);
