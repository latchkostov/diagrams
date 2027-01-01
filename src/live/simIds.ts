/** A unique id from a base, e.g. "storm", "storm-2", "storm-3". */
export function uniqueSimId(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const clean = slugify(base) || "simulation";
  if (!used.has(clean)) return clean;
  for (let i = 2; ; i++) if (!used.has(`${clean}-${i}`)) return `${clean}-${i}`;
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 48);
}
