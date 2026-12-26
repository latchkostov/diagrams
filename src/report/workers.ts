import { EvidenceStopped, EvidenceUnavailable, playSimulations } from "../checks/evidenceClient";
import { OutageRuns } from "../checks/outageRuns";
import { runChecksOffThread } from "../canvas/checks/runner";
import { noOutages } from "../checks/outageWords";
import { t } from "../i18n";
import { bareNodeFilter, renderDiagramImage } from "../interop/image";
import { trafficHeadroom } from "../live/trafficHeadroom";
import type { Result } from "../live/trafficCheckWords";
import type { DiagramFile } from "../model/types";
import type { ReportPicture } from "./document";
import { ReportFailure, type FinishedOutages, type Workers } from "./work";

// The report's pieces, each by the code its panel uses.

/** Room for a page of text beside the picture: past this the file gets hard to mail. */
const PICTURE_SCALE = 2;

async function sizeOf(url: string): Promise<{ width: number; height: number }> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return { width: image.naturalWidth / PICTURE_SCALE, height: image.naturalHeight / PICTURE_SCALE };
}

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("The picture couldn't be read"));
    reader.readAsDataURL(blob);
  });

const nextFrame = () =>
  new Promise<void>((resolve) => {
    // A tab in the background gets no frames, and its report should still finish.
    const timer = setTimeout(resolve, 100);
    requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve();
    });
  });

/** The size of the smallest text on the canvas, as the picture has it: at 1:1, whatever the zoom. */
function smallestText(): number | undefined {
  let smallest: number | undefined;
  const look = (el: Element) => {
    // What the picture leaves out, with everything in it.
    if (!bareNodeFilter(el)) return;
    if (
      el.getClientRects().length &&
      [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue?.trim())
    ) {
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size > 0) smallest = Math.min(smallest ?? size, size);
    }
    for (const child of el.children) look(child);
  };
  const viewport = document.querySelector('[data-testid="canvas-wrap"] .react-flow__viewport');
  for (const child of viewport?.children ?? []) look(child);
  return smallest;
}

/** `unchanged`: whether the canvas still shows the diagram the report is about. */
export function reportWorkers(diagram: DiagramFile, unchanged: () => boolean): Workers {
  return {
    async picture(signal, progress): Promise<ReportPicture> {
      const check = () => {
        if (!unchanged()) throw new ReportFailure(t("report.failedChanged"));
      };
      // Out of the effect that asks for it: the canvas is drawn whole at once, which React can't do inside one.
      await Promise.resolve();
      let text: number | undefined;
      const blob = await renderDiagramImage("png", {
        scale: PICTURE_SCALE,
        // The report is about the diagram: a moment of a run would be in it without a word.
        bare: true,
        signal,
        check,
        // The dialog covers the canvas and makes it inert, and its own buttons must keep working.
        holdInput: false,
        onProgress: (done) => {
          // The canvas is drawn whole by now, with the names a zoomed-out one leaves out.
          text ??= smallestText();
          progress(done, 1);
        },
      });
      const url = await asDataUrl(blob);
      return { url, ...(await sizeOf(url)), ...(text ? { text } : {}) };
    },

    checks: () => runChecksOffThread(diagram),

    async headroom(signal, progress, { workload }): Promise<Result> {
      const scan = trafficHeadroom(...workload);
      for (let step = 1; ; step++) {
        const { value } = scan.next();
        if (value && value.kind !== "checking") return value;
        if (!value) throw new Error("The traffic check ended without a result");
        progress(step);
        await nextFrame();
        signal.throwIfAborted();
      }
    },

    async simulations(signal, progress) {
      const run = playSimulations(diagram, ({ index, total }) => progress(index, total), {
        drills: true,
        results: true,
      });
      signal.addEventListener("abort", run.cancel, { once: true });
      try {
        return await run.done;
      } catch (err) {
        if (err instanceof EvidenceStopped) throw err;
        throw err instanceof EvidenceUnavailable
          ? new ReportFailure(
              err.reason === "timeout" ? t("checksCard.stoppedTimeout") : t("checksCard.stoppedUnsupported"),
            )
          : err;
      }
    },

    outages: (signal, progress, { traffic }) =>
      new Promise<FinishedOutages>((resolve, reject) => {
        const runs = new OutageRuns(undefined, true);
        const leave = runs.subscribe(() => {
          const view = runs.get();
          if (view.status === "running") {
            if (view.total !== undefined) progress(view.done, view.total);
            return;
          }
          leave();
          if (view.status === "idle") reject(new Error("Stopped"));
          // It may work the next time, so it's a failure to try again and not an answer to keep.
          else if (view.status === "none" && view.why === "unsupported")
            reject(new ReportFailure(noOutages(view.why, traffic !== null)));
          else if (view.status === "none" ? view.why === "failed" : view.early === "failed")
            reject(new Error("The outages couldn't be played"));
          else resolve(view);
        });
        signal.addEventListener("abort", () => runs.stop(), { once: true });
        runs.start(diagram, traffic);
      }),
  };
}
