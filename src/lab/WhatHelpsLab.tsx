import "../styles/checks.css";
import { HelpListView } from "../checks/ui/HelpList";
import { whatHelpsViews } from "./whatHelpsFixture";

const nothing = () => {};

export function WhatHelpsLab({ state, canEdit }: { state: string; canEdit: boolean }) {
  const { view, trouble, stale = false } = whatHelpsViews[state];
  return (
    <div className="lv-note" style={{ position: "static", width: 320 }} data-testid="lab-what-helps">
      <div className="checks-breaks-detail" style={{ padding: 8 }}>
        <HelpListView
          view={view}
          trouble={trouble}
          onTrouble={trouble === "cut" ? undefined : nothing}
          stale={stale}
          onRun={nothing}
          onStop={nothing}
          onTry={canEdit ? nothing : undefined}
        />
      </div>
    </div>
  );
}
