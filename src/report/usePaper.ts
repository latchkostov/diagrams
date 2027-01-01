import { useEffect, useRef, type RefObject } from "react";
import type { ReportDocument } from "./document";
import { toHtml } from "./html";

/** A document in a dialog: its page, and how it gets printed (./Paper.tsx shows it). */
export interface Paper {
  /** Undefined until there's something to show; then `html` is "". */
  document?: ReportDocument;
  html: string;
  frame: RefObject<HTMLIFrameElement | null>;
  /** The preview has this page now. */
  onLoaded(shown: string): void;
  print(): void;
}

export function usePaper(document: ReportDocument | undefined): Paper {
  const html = document ? toHtml(document) : "";
  const frame = useRef<HTMLIFrameElement>(null);
  // The page in the frame can be a moment behind the document, and what's printed must be the document.
  const loaded = useRef("");
  /** The page someone asked to print, until it has loaded. */
  const toPrint = useRef<string>(undefined);
  const print = () => {
    if (loaded.current === html) frame.current?.contentWindow?.print();
    else toPrint.current = html;
  };
  // They changed what's in it instead: that's another document, and nobody has asked to print it.
  useEffect(() => () => void (toPrint.current = undefined), [html]);
  const onLoaded = (shown: string) => {
    loaded.current = shown;
    if (toPrint.current !== shown) return;
    toPrint.current = undefined;
    print();
  };
  return { document, html, frame, onLoaded, print };
}
