import { t } from "../../i18n";
import { formatPercent } from "../../i18n/format";
import { partitionShare } from "../../sim/hotKeys";
import { Disclosure } from "./Disclosure";
import { SimInput } from "./SimulationFields";

/** Below this, a key is no more than any other, and a topic that has one is played with a line for each partition. */
const SMALLEST = 5;

/**
 * The part of a log's messages that one key gets (`hotKeyShare`, docs/SIMULATION.md), in percent. Empty or 0: spread
 * evenly, and nothing is saved. A file may hold a smaller share than can be typed here; it's shown as it is.
 */
export function HotKeyField({
  share,
  partitions,
  assignment = "",
  set,
}: {
  share: unknown;
  partitions: number;
  /** What the broker calls its partitions (model/brokers.ts). */
  assignment?: string;
  set: (share: number | undefined) => void;
}) {
  const part = typeof share === "number" && share > 0 ? Math.min(1, share) : 0;
  return (
    <Disclosure
      id="hot-key"
      title={t("inspector.hotKey")}
      summary={part ? t("inspector.hotKeySummary", { share: formatPercent(part, 1) }) : t("inspector.hotKeyEven")}
      description={t("inspector.hotKeyHint", { unit: assignment })}
    >
      <SimInput
        name="hotKeyShare"
        field={{
          label: t("inspector.hotKeyShare"),
          unit: "%",
          kind: "number",
          min: 0,
          max: 100,
          step: 5,
          placeholder: t("inspector.hotKeyEven"),
          hint: "",
        }}
        value={part ? Math.round(part * 1000) / 10 : undefined}
        onChange={(v) => set(typeof v === "number" && v > 0 ? Math.max(SMALLEST, v) / 100 : undefined)}
      />
      {!!part && (
        <p className="insp-note" data-testid="inspector-hot-key-note">
          {partitions < 2
            ? t("inspector.hotKeyOnePartition", { unit: assignment })
            : part === 1
              ? t("inspector.hotKeyAll", { unit: assignment, partitions })
              : t("inspector.hotKeyNote", {
                  unit: assignment,
                  partitions,
                  share: formatPercent(partitionShare(0, part, partitions)),
                })}
        </p>
      )}
    </Disclosure>
  );
}
