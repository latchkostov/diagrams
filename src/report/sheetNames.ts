import { outageBoundary, outageHead, outageNames } from "../checks/outageWords";
import { t } from "../i18n";
import { isolate } from "../live/bidi";
import type { DiagramFile } from "../model/types";

/**
 * Every one of several components by a name that tells it from the others, for when somebody has to go by the list. Those
 * that share a name are told apart by their boundaries, and where that isn't enough it says how many of them it is.
 */
export function everyName(diagram: DiagramFile): (ids: readonly string[]) => string[] {
  const called = outageNames(diagram);
  const within = outageBoundary(diagram, () => undefined);
  const full = (id: string) => outageHead(called(id), within(id));
  const among = (name: (id: string) => string) => {
    const all = new Map<string, number>();
    for (const { id } of diagram.nodes) all.set(name(id), (all.get(name(id)) ?? 0) + 1);
    return all;
  };
  const [all, allFull] = [among(called), among(full)];
  return (ids) => {
    const count = (name: (id: string) => string) => {
      const times = new Map<string, number>();
      for (const id of ids) times.set(name(id), (times.get(name(id)) ?? 0) + 1);
      return times;
    };
    const [times, timesFull] = [count(called), count(full)];
    const names = ids.map((id) => {
      const name = called(id);
      const total = all.get(name)!;
      if (times.get(name) === total)
        return total > 1 ? t("whatBreaks.severalNamed", { name: isolate(name), count: total }) : isolate(name);
      const some = timesFull.get(full(id))!;
      const ofThem = allFull.get(full(id))!;
      return some === ofThem
        ? some > 1
          ? t("whatBreaks.severalNamed", { name: isolate(full(id)), count: some })
          : isolate(full(id))
        : t("drillSheet.someNamed", { count: some, total: ofThem, name: isolate(full(id)) });
    });
    return [...new Set(names)];
  };
}
