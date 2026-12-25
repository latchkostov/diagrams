/** The move that puts `v` on the grid (0: no grid, so none). */
export const snapGrid = (v: number, grid: number) => (grid > 0 ? Math.round(v / grid) * grid - v : 0);

/**
 * Grid-true nudging (Snapping on): the arrow keys move the selection's corner to the next grid line in
 * that direction (`grid`), and Shift moves it `far` and onto the grid. Returns the move for one axis.
 */
export function nudgeOnGrid(v: number, dir: -1 | 0 | 1, grid: number, far: number | null): number {
  if (!dir) return 0;
  if (far !== null) return Math.round((v + dir * far) / grid) * grid - v;
  const next = dir > 0 ? Math.floor(v / grid + 1e-9) * grid + grid : Math.ceil(v / grid - 1e-9) * grid - grid;
  return next - v;
}
