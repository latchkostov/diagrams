import "../styles/checks.css";
import { WhatBreaksView } from "../checks/ui/WhatBreaks";
import { whatBreaksNames, whatBreaksOffers, whatBreaksOutcomes, whatBreaksViews } from "./whatBreaksFixture";

const nothing = () => {};

export function WhatBreaksLab() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", gap: 16 }} data-testid="lab-what-breaks">
      {whatBreaksViews.map(({ id, view, stale = false }) => (
        <div key={id} className="lv-note" style={{ position: "static", width: 340 }} data-testid={`lab-breaks-${id}`}>
          <WhatBreaksView
            view={view}
            stale={stale}
            offers={id === "offers" ? whatBreaksOffers : undefined}
            simulations={[]}
            traffic={null}
            used={null}
            name={(node) => whatBreaksNames[node] ?? node}
            rank={(node) => whatBreaksOutcomes.findIndex((o) => o.node === node)}
            onTraffic={nothing}
            onRun={nothing}
            onStop={nothing}
            onSelect={nothing}
            onPlay={nothing}
          />
        </div>
      ))}
    </div>
  );
}
