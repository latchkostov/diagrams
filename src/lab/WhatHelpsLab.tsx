import "../styles/checks.css";
import { HelpListView } from "../checks/ui/HelpList";
import { whatHelpsCallers, whatHelpsViews } from "./whatHelpsFixture";

const nothing = () => {};

export function WhatHelpsLab({ state, canEdit }: { state: string; canEdit: boolean }) {
  const { view, stale = false } = whatHelpsViews[state];
  return (
    <div className="lv-note" style={{ position: "static", width: 320 }} data-testid="lab-what-helps">
      <div className="checks-breaks-detail" style={{ padding: 8 }}>
        <HelpListView
          view={view}
          stale={stale}
          caller={(edge) => whatHelpsCallers[edge]}
          onRun={nothing}
          onStop={nothing}
          onTry={canEdit ? nothing : undefined}
        />
      </div>
    </div>
  );
}
