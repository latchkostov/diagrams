import { useState } from "react";
import { FallbackFields } from "../canvas/inspector/FallbackFields";
import { LiveLabStage } from "../live/LiveLabStage";
import type { FallbackPolicy } from "../model/admission";
import { FALLBACK_MOMENTS, fallbackDrillFixture } from "./fallbackFixture";

/** The Inspector's switch and time, above the call pill at one moment of an outage. */
export function FallbackLab({ moment }: { moment: keyof typeof FALLBACK_MOMENTS }) {
  const [fallback, setFallback] = useState<FallbackPolicy | null>({});
  return (
    <div data-testid="lab-fallback" style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div className="insp" style={{ position: "static", width: 300 }}>
        <FallbackFields fallback={fallback} set={setFallback} />
      </div>
      <div style={{ flex: 1, minHeight: 420, position: "relative" }}>
        <LiveLabStage
          key={moment}
          diagram={fallbackDrillFixture()}
          initial={{ sim: "outage", seekMs: FALLBACK_MOMENTS[moment], paused: true }}
        />
      </div>
    </div>
  );
}
