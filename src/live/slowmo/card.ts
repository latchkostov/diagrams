import { t } from "../../i18n";
import { formatDuration as formatSpan } from "../../trace/format";
import { PACING } from "./pacing";
import type { SlowSession, SlowState } from "./session";

/** While slow motion plays, the trace card is its event list: the replayed journey, the hop being told. */
export function slowTraceCard(
  { status, script, trace, playing, row, activeRows }: SlowState,
  slow: Pick<SlowSession, "toggle" | "seekRow">,
  end: () => void,
) {
  if (status !== "on" || !script || !trace) return null;
  const note = [
    script.unfinished
      ? t("liveSession.recordedFor", { duration: t("liveSession.lookAhead"), summary: script.summary })
      : "",
    script.duration > PACING.longScript ? t("liveSession.longReplay", { duration: formatSpan(script.duration) }) : "",
  ]
    .filter(Boolean)
    .join(" ");
  return {
    trace: { rootId: trace.rootId, current: trace },
    card: {
      playing,
      row,
      activeRows,
      onToggle: () => slow.toggle(),
      onSeek: (key: string) => slow.seekRow(key),
      onExit: end,
      hiddenCopies: script.hiddenCopies,
      note: note || undefined,
    },
  };
}
