import "../styles/capacity.css";
import { TryResult } from "../live/tryTraffic/TryResult";
import { tryTrafficNames, tryTrafficQueues, tryTrafficStates } from "./tryTrafficFixture";

export function TryTrafficLab({ state, canPlay }: { state: string; canPlay: boolean }) {
  const { view, stale = false, refused, calculated, simulation = null } = tryTrafficStates[state];
  return (
    <div className="lv-panel" style={{ position: "static", width: 360, padding: 16 }} data-testid="lab-try-traffic">
      <div className="cap-traffic-check">
        <TryResult
          view={view}
          stale={stale}
          refused={refused}
          title={simulation}
          name={(id) => tryTrafficNames[id] ?? id}
          isQueue={(id) => tryTrafficQueues.includes(id)}
          calculated={calculated}
          onPlay={canPlay ? () => {} : undefined}
        />
      </div>
    </div>
  );
}
