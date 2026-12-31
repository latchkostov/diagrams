// The order of the components within each column of a layered layout, chosen so that few lines cross
// (docs/research/fewer-crossings.md). Lines count as straight here, from the middle of one card to the middle of the
// other, whatever number of columns they span: a cheap stand-in for the router. Every step has to pay, so the result is
// never worse than the order it starts from, and work is counted, not timed: the same input gives the same order anywhere.

/** What a line through a card's row counts for, in crossings. Different weights give different good orders to route. */
const CARD = [0.5, 2, 0];
type Links = readonly { from: string; to: string }[];
/** Reorders the columns of a layered layout in place. Nothing: they stay as its sweeps left them. */
export type Order = ((columns: string[][], links: Links) => void) | undefined;
/** The orders there are to choose from. */
export const ORDERS: readonly NonNullable<Order>[] = CARD.map(
  (card) => (columns, links) => improveOrder(columns, links, card),
);
/** What one row of height counts for: enough to prefer the shorter of two equals. */
const ROW = 0.05;
/** Pairs of lines compared at most: about 5 ms. */
const WORK = 250_000;
/** How many crossings worse a component's walk may get on the way to a better place. */
const REACH = 5;
/** With more lines than this even listing the pairs takes too long. */
const LINES = 1500;

/** `links` are pairs of ids; which one comes first doesn't matter. `card` is one of `CARD`. */
function improveOrder(columns: string[][], links: Links, card: number): void {
  const ids = columns.flat();
  const at = new Map(ids.map((id, i) => [id, i]));
  // A component's row, from the middle of its column: columns are centred on one line.
  const row = new Float64Array(ids.length);
  const columnOf = new Int32Array(ids.length);
  const cells = columns.map((list, c) =>
    list.map((id, i) => {
      const n = at.get(id)!;
      columnOf[n] = c;
      row[n] = i - (list.length - 1) / 2;
      return n;
    }),
  );
  const seen = new Set<number>();
  const [a, b]: [number[], number[]] = [[], []];
  for (const { from, to } of links) {
    let [p, q] = [at.get(from), at.get(to)];
    if (p === undefined || q === undefined || columnOf[p] === columnOf[q]) continue;
    if (columnOf[p] > columnOf[q]) [p, q] = [q, p];
    const key = p * ids.length + q;
    if (seen.has(key)) continue;
    seen.add(key);
    a.push(p);
    b.push(q);
  }
  if (a.length < 2 || a.length > LINES) return;
  const lines = ids.map((): number[] => []);
  a.forEach((p, i) => (lines[p].push(i), lines[b[i]].push(i)));
  const first = Int32Array.from(a, (p) => columnOf[p]);
  const last = Int32Array.from(b, (q) => columnOf[q]);
  /** The lines that go over each column without ending there. */
  const over = columns.map((_, c) => a.flatMap((_, i) => (first[i] < c && c < last[i] ? [i] : [])));
  /** For a line over some column: the lines that share a stretch between two columns with it, and so could cross it. */
  const beside = a.map((_, i) =>
    last[i] - first[i] > 1 ? a.flatMap((_, j) => (j !== i && first[j] < last[i] && first[i] < last[j] ? [j] : [])) : [],
  );
  // Each line as `base + slope * column`.
  const base = new Float64Array(a.length);
  const slope = new Float64Array(a.length);
  const draw = (n: number) => {
    for (const i of lines[n]) {
      slope[i] = (row[b[i]] - row[a[i]]) / (last[i] - first[i]);
      base[i] = row[a[i]] - slope[i] * first[i];
    }
  };
  ids.forEach((_, n) => draw(n));

  let work = WORK;
  const stamp = new Int32Array(a.length);
  let pass = 0;
  /**
   * What two neighbours in a column cost where they stand, each pair of lines once. Trading places changes nothing
   * between a line to the next column and one that ends beside them, so those pairs are left out.
   */
  const cost = (p: number, q: number) => {
    let sum = 0;
    pass++;
    for (const own of [lines[p], lines[q]])
      for (const i of own) {
        if (stamp[i] === pass) continue;
        stamp[i] = pass;
        sum += ROW * Math.abs(row[a[i]] - row[b[i]]);
        if (card)
          for (let c = first[i] + 1; c < last[i]; c++) {
            const size = cells[c].length;
            const slot = base[i] + slope[i] * c + (size - 1) / 2;
            const near = Math.round(slot);
            if (near >= 0 && near < size && Math.abs(slot - near) < 0.35) sum += card;
          }
        const long = last[i] - first[i] > 1;
        for (const others of long ? [beside[i]] : [over[columnOf[p]], lines[own === lines[p] ? q : p]]) {
          work -= others.length;
          for (const j of others) {
            if (stamp[j] === pass) continue;
            const from = first[i] > first[j] ? first[i] : first[j];
            const to = last[i] < last[j] ? last[i] : last[j];
            const apart = base[i] - base[j];
            const turn = slope[i] - slope[j];
            if (from < to && (apart + turn * from) * (apart + turn * to) < -1e-9) sum++;
          }
        }
      }
    return sum;
  };
  const swap = (cell: number[], i: number, j: number) => {
    const [p, q] = [cell[i], cell[j]];
    [cell[i], cell[j], row[p], row[q]] = [q, p, row[q], row[p]];
    draw(p);
    draw(q);
  };

  // Sifting: each component walks along its column, one neighbour at a time, and stays where it cost least.
  for (let better = true, back = false; better && work > 0; back = !back) {
    better = false;
    for (const cell of back ? [...cells].reverse() : cells)
      for (const n of cell.length > 1 ? [...cell] : []) {
        if (!lines[n].length || work <= 0) continue;
        const start = cell.indexOf(n);
        let [best, least] = [start, -1e-6];
        for (const step of [-1, 1]) {
          let i = start;
          let change = 0;
          for (; cell[i + step] !== undefined && change < least + REACH; i += step) {
            const before = cost(n, cell[i + step]);
            swap(cell, i, i + step);
            change += cost(n, cell[i]) - before;
            if (change < least) [best, least] = [i + step, change];
          }
          for (; i !== start; i -= step) swap(cell, i, i - step);
        }
        for (let i = start; i !== best;) {
          const step = Math.sign(best - i);
          swap(cell, i, i + step);
          i += step;
          better = true;
        }
      }
  }
  cells.forEach((cell, c) => (columns[c] = cell.map((n) => ids[n])));
}
