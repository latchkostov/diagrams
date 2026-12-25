import { useState } from "react";
import { t } from "../i18n";
import type { TracesUpdateDialogProps } from "../tracesUpdate/TracesUpdateDialog";
import { TracesUpdateDialog } from "../interop/ui/lazyDialogs";

type Shown = Pick<TracesUpdateDialogProps, "opened" | "diagram">;

/** Newer traces of a small shop: a week later one part is slower, one fails, one is new and one isn't in the file. */
export function TracesUpdateLab() {
  const [shown, setShown] = useState<Shown>();
  const open = async () => {
    const [{ importTraces }, { overlap }, shop] = await Promise.all([
      import("../interop/traces/import"),
      import("../tracesUpdate/match"),
      import("./newerShop"),
    ]);
    const read = (name: string, text: string) => {
      const outcome = importTraces([{ name, text }]);
      if (outcome.ok !== true) throw new Error("The Lab's traces don't import");
      return outcome;
    };
    const { diagram } = read("last-week.json", shop.lastWeek());
    const outcome = read("this-week.json", shop.thisWeek());
    setShown({ diagram, opened: { outcome, name: "this-week.json", ...overlap(diagram, outcome.traces!) } });
  };
  const close = () => setShown(undefined);
  return (
    <div>
      <button type="button" className="btn" onClick={() => void open()} data-testid="traces-update-lab-open">
        {t("file.newerTraces")}
      </button>
      {shown && <TracesUpdateDialog {...shown} onNew={close} onClose={close} />}
    </div>
  );
}
