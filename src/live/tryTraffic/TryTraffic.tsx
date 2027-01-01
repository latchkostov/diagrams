import { useStore } from "@xyflow/react";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useInteraction } from "../../canvas/interaction";
import type { SummaryStore } from "../../canvas/summary/live";
import { GROUP_PREFIX } from "../../canvas/types";
import { t, useLocale } from "../../i18n";
import { brokerRole } from "../../sim/topology";
import { stencilRole } from "../../stencils/roles";
import { formatMultiplier } from "../capacityModel";
import { isolate } from "../bidi";
import { LiveContext } from "../context";
import { draftProblem } from "../draftProblem";
import { uniqueSimId } from "../storm";
import { componentNames } from "./names";
import { tryRunsOf, type Workload } from "./tryRuns";
import { TryResult } from "./TryResult";
import { shown } from "./words";

// Try it in the simulation, in Inputs & capacity under Check traffic limits: what was measured, in words. Loads when
// it's asked for (../TrafficCheck.tsx has the button).

/** How the panel's button works the runs: what it does next, and how Esc stops them. */
export interface TryHandle {
  running: boolean;
  /** Something was played already. */
  again: boolean;
  press(): void;
  stop(): boolean;
}

export interface TryTrafficProps {
  workload: Workload;
  /** What Check traffic limits found: the first setting over a limit, null for none up to 10×. */
  calculated?: number | null;
  /** Why the run can't be changed here (slow motion is on): Play is off. */
  disabledHint?: string;
  /** Asked for just now: play. Otherwise the last result shows. */
  asked: boolean;
  onHandle(handle: TryHandle | null): void;
}

/** The simulation Play last opened: the panel is a new one for it, and the keyboard stays on the button. */
const refocus = new WeakMap<object, string>();

export function TryTraffic({ workload, calculated, disabledHint, asked, onHandle }: TryTrafficProps) {
  useLocale();
  const live = useContext(LiveContext)!;
  const runs = tryRunsOf(live.controller);
  const view = useSyncExternalStore(runs.subscribe, runs.get);
  const stale = useSyncExternalStore(runs.subscribe, runs.isStale);
  const interaction = useInteraction();
  const drawn = useStore((s) => (s as unknown as SummaryStore).ldSummary);
  const now = useRef(workload);
  const play = useRef<HTMLButtonElement>(null);
  const running = view.status === "running";

  useLayoutEffect(() => {
    now.current = workload;
    runs.look(workload);
  }, [runs, workload]);
  useEffect(() => {
    if (asked) runs.start(now.current);
    if (refocus.get(runs) === workload.simulation.id && play.current)
      interaction?.dispatch({ type: "dialog.tab", target: play.current });
    refocus.delete(runs);
    // Closing the panel, or leaving Live, stops it: nothing plays where nobody can see it or stop it.
    return () => void runs.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as it opens
  }, [runs]);
  const again = view.status !== "idle";
  useLayoutEffect(() => {
    onHandle({
      running,
      again,
      press: () => (running ? runs.stop() : runs.start(now.current)),
      stop: () => runs.stop(),
    });
  }, [running, again, runs, onHandle]);
  useEffect(() => () => onHandle(null), [onHandle]);

  const { diagram } = workload;
  const nodes = useMemo(() => new Map(diagram.nodes.map((n) => [n.id, n])), [diagram]);
  // What stands for it on the canvas: its boundary's card, when that's collapsed.
  const name = componentNames(diagram, (id) => {
    const [at] = drawn?.at([id]) ?? [id];
    return at === id ? undefined : at.slice(GROUP_PREFIX.length);
  });
  const isQueue = (id: string) => brokerRole(stencilRole(nodes.get(id)?.stencil ?? ""));
  const title = runs.title();
  // The run whose numbers are shown, as Play opens it. Live refuses it where the file would get too much traffic.
  const at = view.status === "done" ? shown(view) : undefined;
  const traffic = at && view.status === "done" ? isolate(formatMultiplier(view.plan.levels[at.level])) : "";
  const draft =
    at &&
    runs.simulationOf(at, {
      id: uniqueSimId(
        "traffic",
        live.simulations.map((s) => s.id),
      ),
      title:
        title === null
          ? t("tryTraffic.simulationOwn", { traffic })
          : t("tryTraffic.simulation", { simulation: title, traffic }),
    });
  const refused = useMemo(
    () => !!draft && !stale && !!draftProblem(diagram, draft),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- another name changes nothing
    [view, diagram, stale],
  );
  const open = () => {
    if (!draft) return;
    runs.opens(draft, diagram);
    refocus.set(runs, draft.id);
    live.runDraft?.(draft);
  };

  return (
    <TryResult
      view={view}
      stale={stale}
      title={title}
      name={name}
      isQueue={isQueue}
      calculated={calculated}
      disabledHint={disabledHint}
      refused={refused}
      onPlay={live.runDraft && open}
      playRef={play}
    />
  );
}
