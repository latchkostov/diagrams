import { EvidenceStopped, EvidenceUnavailable, playSimulations } from "../checks/evidenceClient";
import { OutageRuns } from "../checks/outageRuns";
import { runChecksOffThread } from "../canvas/checks/runner";
import { t } from "../i18n";
import { renderDiagramImage } from "../interop/image";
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

/** `unchanged`: whether the canvas still shows the diagram the report is about. */
export function reportWorkers(diagram: DiagramFile, unchanged: () => boolean): Workers {
  return {
    async picture(signal, progress): Promise<ReportPicture> {
      const check = () => {
        if (!unchanged()) throw new ReportFailure(t("report.failedChanged"));
      };
      // Out of the effect that asks for it: the canvas is drawn whole at once, which React can't do inside one.
      await Promise.resolve();
      const blob = await renderDiagramImage("png", {
        scale: PICTURE_SCALE,
        signal,
        check,
        // The dialog covers the canvas and makes it inert, and its own buttons must keep working.
        holdInput: false,
        onProgress: (done) => progress(done, 1),
      });
      const url = await asDataUrl(blob);
      return { url, ...(await sizeOf(url)) };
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
        const runs = new OutageRuns();
        const leave = runs.subscribe(() => {
          const view = runs.get();
          if (view.status === "running") {
            if (view.total !== undefined) progress(view.done, view.total);
            return;
          }
          leave();
          if (view.status === "idle") reject(new Error("Stopped"));
          else resolve(view);
        });
        signal.addEventListener("abort", () => runs.stop(), { once: true });
        runs.start(diagram, traffic);
      }),
  };
}
