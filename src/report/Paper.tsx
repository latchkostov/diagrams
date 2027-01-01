import { useDeferredValue, useEffect, useRef, useState } from "react";
import { t } from "../i18n";
import { downloadBlob } from "../interop/files";
import { copyText } from "../interop/ui/copyText";
import { Glyph } from "../interop/ui/glyphs";
import { notify } from "../interop/ui/toast";
import { toMarkdown } from "./markdown";
import type { Paper } from "./usePaper";

// What a dialog with a document in it does: show the page, print it, save it and copy it. For the review report
// (./ReportDialog.tsx) and the drill sheet (./DrillSheetDialog.tsx).

/** The dialog's buttons. `fileName`: without its extension. */
export function PaperActions({
  paper: { document, html, print },
  ready,
  fileName,
  copied,
  onClose,
}: {
  paper: Paper;
  ready: boolean;
  fileName: string;
  copied: string;
  onClose: () => void;
}) {
  const save = (text: string, type: string, extension: string) => {
    const name = `${fileName}.${extension}`;
    downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), name, null);
    notify(t("report.saved", { name }), { kind: "success" });
  };
  const saveMarkdown = () => document && save(toMarkdown(document), "text/markdown", "md");
  const copy = async () => {
    if (!document) return;
    const ok = await copyText(toMarkdown(document));
    notify(ok ? copied : t("report.copyFailed"), { kind: ok ? "success" : "error" });
  };
  return (
    <div className="report-actions">
      <button type="button" className="btn report-close" onClick={onClose} data-testid="report-close">
        {t("common.close")}
      </button>
      <span className="ix-grow" />
      <button type="button" className="btn" disabled={!ready} onClick={print} data-testid="report-print">
        {t("report.print")}
      </button>
      <button type="button" className="btn" disabled={!ready} onClick={() => void copy()} data-testid="report-copy">
        <Glyph name="copy" size={14} /> {t("report.copyMarkdown")}
      </button>
      <button type="button" className="btn" disabled={!ready} onClick={saveMarkdown} data-testid="report-save-markdown">
        {t("report.saveMarkdown")}
      </button>
      <button
        type="button"
        className="btn btn-primary"
        disabled={!ready}
        onClick={() => save(html, "text/html", "html")}
        data-testid="report-save-html"
      >
        <Glyph name="download" size={14} /> {t("report.saveHtml")}
      </button>
    </div>
  );
}

/**
 * The very page that's saved and printed. It has no scripts and the frame allows none; it's shown at its full height
 * in a region that scrolls, so the keyboard scrolls it without entering the frame.
 */
export function Preview({ paper: { html, frame, onLoaded }, label }: { paper: Paper; label: string }) {
  // Behind the clicks and the progress: loading a page with a large picture takes a moment.
  const shown = useDeferredValue(html);
  const [height, setHeight] = useState<number>();
  const measure = () => {
    const root = frame.current?.contentDocument?.documentElement;
    // The page's own height, not the frame's: a shorter page must shrink it again.
    const main = root?.querySelector("main");
    if (main) setHeight(Math.ceil(main.getBoundingClientRect().height));
  };
  const latest = useRef(measure);
  useEffect(() => {
    latest.current = measure;
  });
  useEffect(() => {
    if (!frame.current || typeof ResizeObserver !== "function") return;
    const watch = new ResizeObserver(() => latest.current());
    watch.observe(frame.current);
    return () => watch.disconnect();
  }, [frame]);
  return (
    <div
      className="report-preview"
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the arrow keys scroll it
      tabIndex={0}
      data-testid="report-preview"
    >
      <iframe
        ref={frame}
        title={label}
        // The same origin, so that this window may measure and print it. Nothing in it can run.
        sandbox="allow-same-origin allow-modals"
        tabIndex={-1}
        srcDoc={shown}
        style={{ height }}
        onLoad={() => {
          measure();
          onLoaded(shown);
        }}
        data-testid="report-page"
      />
    </div>
  );
}
