import { t, useLocale } from "../../i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { lazyComponent } from "../../lib/lazyLoad";
import { Glyph } from "./glyphs";

/** What can be dropped: read only while a file hangs over the page, so it loads then. The target itself never waits. */
const DropFormats = lazyComponent(
  () => import("./DropFormats").then((m) => m.DropFormats),
  () => null,
);

/** What can take a dropped file: a component. Not a note, a shape, a zone or a group, which send nothing. */
const COMPONENT = ".react-flow__node:not(.react-flow__node-annotation, .react-flow__node-boundary)[data-id]";

const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

/**
 * Drop files anywhere on the app to open them (several at once: a compose file with its overrides). Only reacts to OS file drags (not the palette's
 * stencil drags), and shows a full-window target while a file is over the page. `closed`: it takes none, and the browser
 * doesn't open the file in the diagram's place either.
 */
export function DropOverlay({
  onFiles,
  closed = false,
}: {
  onFiles: (files: File[], node?: string) => void;
  closed?: boolean;
}) {
  useLocale();
  const [active, setActive] = useState(false);
  const depth = useRef(0);
  const onFilesRef = useRef(onFiles);
  useLayoutEffect(() => {
    onFilesRef.current = onFiles;
  });

  useEffect(() => {
    if (closed) {
      const refuse = (e: DragEvent) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
      };
      const listening = new AbortController();
      for (const type of ["dragenter", "dragover", "drop"] as const)
        window.addEventListener(type, refuse, { signal: listening.signal });
      return () => listening.abort();
    }
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current++;
      setActive(true);
    };
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setActive(false);
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth.current = 0;
      setActive(false);
      const files = [...(e.dataTransfer?.files ?? [])];
      // A CSV of traffic is for the component under the pointer, if any (the overlay itself is on top of it).
      const under = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((el) => el.closest<HTMLElement>(COMPONENT))
        .find((el) => el);
      if (files.length) onFilesRef.current(files, under?.dataset.id);
    };
    const listening = new AbortController();
    const { signal } = listening;
    window.addEventListener("dragenter", enter, { signal });
    window.addEventListener("dragover", over, { signal });
    window.addEventListener("dragleave", leave, { signal });
    window.addEventListener("drop", drop, { signal });
    return () => {
      listening.abort();
      depth.current = 0;
      setActive(false);
    };
  }, [closed]);

  if (!active) return null;
  return createPortal(
    <div className="ix-drop" data-testid="drop-overlay" data-editor-overlay>
      <div className="ix-drop-card">
        <span className="ix-drop-icon">
          <Glyph name="upload" size={26} />
        </span>
        <strong>{t("fileDialog.dropToOpen")}</strong>
        <DropFormats />
      </div>
    </div>,
    document.body,
  );
}
