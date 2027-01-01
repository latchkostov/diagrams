import { useState } from "react";
import { formatClock } from "../live/format";
import { StoryList } from "../live/RunStory";
import type { DiagramFile } from "../model/types";
import { runStoryViews } from "./runStoryFixture";
import { waitingFixture } from "./waitingFixture";

const longNames = (d: DiagramFile): DiagramFile => ({
  ...d,
  nodes: d.nodes.map((n) => ({ ...n, label: `${n.label} for the northern and western regions` })),
});

export function RunStoryLab({ state }: { state: string }) {
  const { moments, long, words } = runStoryViews[state];
  const [at, setAt] = useState<number>();
  const diagram = long ? longNames(waitingFixture()) : waitingFixture();
  return (
    <div className="lv-note" style={{ position: "static", width: 320 }} data-testid="lab-run-story">
      <StoryList
        moments={moments}
        diagram={diagram}
        jumpable={({ kind }) => !words || kind === "queue"}
        onJump={({ atMs }) => setAt(atMs)}
      />
      {at !== undefined && <p data-testid="lab-run-story-at">{formatClock(at)}</p>}
    </div>
  );
}
