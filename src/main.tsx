// First, so its listeners run before every other on the window (see the modules): holding input for an image export,
// then Esc leaving full screen.
import "./lib/inputHold";
import "./lib/fullscreenEscape";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/mona-sans/wdth.css";
import "@fontsource-variable/geist-mono";
import "@xyflow/react/dist/style.css";
import "./styles/tokens.css";
import "./styles/app.css";
import "./styles/gallery.css";
import "./styles/canvas.css";
// Here, and last, not in ToolRail.tsx: shared with lazy views, the bundler may move it ahead of what it overrides.
import "./styles/canvas/tool-rail.css";
import { SettingsProvider } from "./harness/SettingsProvider";
import { App } from "./App";
import { startStorageLifecycle } from "./lib/storage";
import { startI18n } from "./i18n/start";
import { preloadCanvasView } from "./canvas/loadCanvasView";
import { registerScenarioPlanner } from "./lib/scenarioPlanner";
import { registerEditorRequestChecks } from "./lib/registerEditorRequestChecks";
import { redirectRetiredExample } from "./examples/retired";
import { adoptRetiredExampleEdits } from "./lib/diagramIO";
import { forgetting } from "./versions/hook";

// A retired example’s address opens its replacement before anything reads the URL (src/examples/retired.ts).
const redirected = redirectRetiredExample(window.location.href);
if (redirected) window.history.replaceState(window.history.state, "", redirected);

// Scenario sizing plays simulations, so in the editor it runs in the checks worker; agent tools, Copy prompt and a
// fix’s re-check read the worker’s results (src/lib/scenarioPlanner.ts). Registered before anything can check.
registerScenarioPlanner((d) => import("./canvas/checks/runner").then((m) => m.planOffThread(d)));
registerEditorRequestChecks();

// This page takes part in Clear everything on this device (the exported HTML viewer, its own entry, doesn't).
startStorageLifecycle();
const language = startI18n();
// Inside the storage lifecycle, so a device clear in another tab can't be undone by a late recovery: edits saved
// under a retired example's slug become one of your diagrams.
void adoptRetiredExampleEdits(language);
// Earlier versions that the last visit had no time to delete.
forgetting.finish();

const render = () =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <SettingsProvider>
        <App />
      </SettingsProvider>
    </StrictMode>,
  );
// In English at once; in another language once its catalog is in (in English if it can't be had). Meanwhile the view
// the address asks for downloads too, so the language doesn't hold it up: the stencil library, else the canvas.
if (language) {
  if (new URLSearchParams(window.location.search).get("view") === "gallery")
    void import("./gallery/GalleryView").catch(() => {});
  else preloadCanvasView();
}
void (language?.then(render, render) ?? render());
