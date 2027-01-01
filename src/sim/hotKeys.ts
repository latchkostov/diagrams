/** The part of a topic's messages that one partition gets: the hot key's are all in the first, the others everywhere. */
export const partitionShare = (number: number, share: number, partitions: number): number =>
  (1 - share) / partitions + (number ? 0 : share);

/**
 * What part of the messages each reader gets, by member: playback's rule (src/sim/engine/keyed.ts), added up. Partition p
 * belongs to reader p mod all of them; a message its member doesn't take goes to the next member that does.
 */
export function readerLoads(
  share: number,
  partitions: number,
  members: readonly { id: string; readers: number }[],
  takes: (id: string) => boolean = () => true,
): Map<string, number[]> {
  const loads = new Map(members.map(({ id, readers }) => [id, Array<number>(readers).fill(0)]));
  const total = members.reduce((sum, { readers }) => sum + readers, 0);
  if (!total) return loads;
  for (let number = 0; number < partitions; number++) {
    let index = number % total,
      at = 0;
    while (index >= members[at].readers) index -= members[at++].readers;
    for (let after = 0; after < members.length; after++) {
      const { id, readers } = members[(at + after) % members.length];
      if (!takes(id)) continue;
      loads.get(id)![after ? number % readers : index] += partitionShare(number, share, partitions);
      break;
    }
  }
  return loads;
}
