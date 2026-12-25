import { useEffect, useEffectEvent, useState } from "react";

const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");

/**
 * While a dialog that wants a file is open, a dropped one is for it, wherever it lands: the app's own drop target would
 * open it as a diagram. True while a file is dragged over the page.
 */
export function useDialogDrop(onFiles: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false);
  const take = useEffectEvent(onFiles);
  useEffect(() => {
    let depth = 0;
    const on = (type: string, run: (e: DragEvent) => void) => {
      const listener = (e: Event) => {
        const drag = e as DragEvent;
        if (!hasFiles(drag)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        run(drag);
      };
      window.addEventListener(type, listener, true);
      return () => window.removeEventListener(type, listener, true);
    };
    const off = [
      on("dragenter", () => setOver(++depth > 0)),
      on("dragleave", () => setOver((depth = Math.max(0, depth - 1)) > 0)),
      on("dragover", (e) => {
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      }),
      on("drop", (e) => {
        depth = 0;
        setOver(false);
        const files = [...(e.dataTransfer?.files ?? [])];
        if (files.length) take(files);
      }),
    ];
    return () => off.forEach((f) => f());
  }, []);
  return over;
}
