import { useEffect, useState } from "react";
import { inChallenge } from "../challenges/route";
import { withCatalogs } from "../i18n/surfaces";
import { lazyComponent } from "../lib/lazyLoad";
import type { LiveController, LiveState } from "./controller";
import { isRecordingActive } from "./record/framing";

/**
 * The story of a run loads when one has ended. Its own file, because an exported file leaves it out
 * (scripts/interactive-viewer.ts), and not a registered surface (src/lib/lazySurfaces.ts), whose list those files hold.
 */
const Story = lazyComponent(() =>
  withCatalogs(
    ["simulation"],
    import("./RunStory").then((m) => m.RunStory),
  ),
);

/**
 * None while a recording is made: it loads only once the run has ended, and would get into the last second. Nor in a
 * puzzle, whose run never says what went wrong, nor when (src/challenges/sealed.ts).
 */
export function RunStory(props: { controller: LiveController; state: LiveState; onJump(): void }) {
  const [recording, setRecording] = useState(isRecordingActive);
  // Live draws again when a recording starts or ends, and the recorder says so right after that.
  useEffect(() => {
    let current = true;
    queueMicrotask(() => current && setRecording(isRecordingActive()));
    return () => {
      current = false;
    };
  });
  return recording || inChallenge() ? null : <Story {...props} />;
}
