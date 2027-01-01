import { useContext, useImperativeHandle, useMemo, useState, type Ref } from "react";
import { t } from "../../i18n";
import { withCatalogs } from "../../i18n/surfaces";
import { lazyComponent } from "../../lib/lazyLoad";
import type { Workload as Planned } from "../trafficCheckWords";
import { LiveContext } from "../context";
import type { TryHandle } from "./TryTraffic";

// The button of Try it in the simulation, beside Check traffic limits. Everything behind it loads when it's pressed.

const TryTraffic = lazyComponent(() => withCatalogs(["tryTraffic"], import("./TryTraffic")).then((m) => m.TryTraffic));

/** Live sessions, by controller, where it was pressed: a panel that opens again shows what was found. */
const asked = new WeakSet<object>();

export interface TryOptions {
  /** The diagram's own rates (Free play), not a simulation's. */
  own: boolean;
  /** Why the run can't be changed here: what was measured can't be played either. */
  disabledHint?: string;
  /** Esc: stops the runs, and says whether there were any. */
  stop?: Ref<() => boolean>;
}

/** The button and what it shows; nothing outside Live. `calculated` is what Check traffic limits found. */
export function useTryTraffic(
  [diagram, simulation]: Planned,
  calculated: number | null | undefined,
  options: TryOptions | undefined,
) {
  const controller = useContext(LiveContext)?.controller;
  const own = !!options?.own;
  const workload = useMemo(() => ({ diagram, simulation, own }), [diagram, simulation, own]);
  // "now": pressed in this panel, so it plays as soon as it has loaded.
  const [open, setOpen] = useState<"now" | "before" | null>(() =>
    controller && asked.has(controller) ? "before" : null,
  );
  const [handle, setHandle] = useState<TryHandle | null>(null);
  useImperativeHandle(options?.stop, () => () => !!handle?.stop(), [handle]);
  if (!options || !controller) return undefined;
  return {
    button: (
      <button
        type="button"
        className="cap-preset"
        data-testid="try-traffic-start"
        title={handle?.running ? t("capacityPanel.tryStopHint") : undefined}
        aria-describedby="cap-try-hint"
        onClick={() => {
          if (handle) return handle.press();
          asked.add(controller);
          setOpen("now");
        }}
      >
        {handle?.running
          ? t("capacityPanel.tryStop")
          : handle?.again
            ? t("capacityPanel.tryAgain")
            : t("capacityPanel.try")}
      </button>
    ),
    hint: (
      <div id="cap-try-hint" style={{ marginBlockStart: 4 }}>
        {t("capacityPanel.tryHint")}
      </div>
    ),
    result: open && (
      <TryTraffic
        workload={workload}
        calculated={calculated}
        disabledHint={options.disabledHint}
        asked={open === "now"}
        onHandle={setHandle}
      />
    ),
  };
}
