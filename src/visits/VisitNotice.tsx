import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Glyph } from "../interop/ui/glyphs";
import { toastBottom } from "../interop/ui/toastStack";
import { notify } from "../interop/ui/toast";
import { modalLayers } from "../lib/modalLayers";
import { t, useLocale } from "../i18n";
import { visitChoice } from "./choice";
import { countVisit, stopCounting } from "./count";
import "./visitNotice.css";

/** How long the line must have been readable, in all, before the visit counts. */
const SHOWN_MS = 20_000;
const TICK_MS = 250;
/** Once the visit is counted, only the line's place is left to look after. */
const SLOW_TICK_MS = 1_000;

// These outlive the line, which steps aside in Live, while presenting and beside a Private diagram.
let shownMs = 0;
let closed = false;

/**
 * Tells a visitor once that visits are counted. The line stays until they close it or turn counting off; this visit is
 * counted when it closes, or once it has been readable for SHOWN_MS in all. Somebody who leaves before then isn't
 * counted and sees it next time.
 */
export function VisitNotice({ shown }: { shown: boolean }) {
  const [open, setOpen] = useState(!closed);
  useLayoutEffect(() => stopCounting, []);
  // Turned off, here or in another tab, VisitsMount takes all of this away.
  if (!open || !shown) return null;
  // countVisit asks again: another tab may have turned it off, or the browser not kept it.
  const count = () => {
    visitChoice.tell();
    countVisit();
  };
  return (
    <Line
      onRead={count}
      onClose={() => {
        count();
        closed = true;
        setOpen(false);
      }}
    />
  );
}

interface LineProps {
  /** It has been readable for long enough. */
  onRead: () => void;
  onClose: () => void;
}

function Line({ onRead, onClose }: LineProps) {
  useLocale();
  const el = useRef<HTMLDivElement>(null);
  const region = useRef<HTMLDivElement>(null);
  // The empty live region comes first and the words later, or a screen reader says nothing. A dialog makes the page
  // behind it inert, and words put there are never said: they wait until it closes.
  const [said, setSaid] = useState(false);
  const read = useRef(onRead);
  useEffect(() => {
    read.current = onRead;
  });
  useLayoutEffect(() => {
    if (el.current) place(el.current);
  }, [said]);
  useEffect(() => {
    const tick = () => {
      const line = el.current;
      if (!line) {
        if (!modalLayers.top && !region.current?.closest("[inert]")) setSaid(true);
      } else {
        if (shownMs < SHOWN_MS && isReadable(line)) {
          shownMs += TICK_MS;
          if (shownMs >= SHOWN_MS) read.current();
        }
        // It doesn't move from under a pointer.
        if (!line.matches(":hover")) place(line);
      }
      timer = setTimeout(tick, shownMs < SHOWN_MS ? TICK_MS : SLOW_TICK_MS);
    };
    let timer = setTimeout(tick, TICK_MS);
    return () => clearTimeout(timer);
  }, []);
  return createPortal(
    <div ref={region} className="visit-notice-region" role="status" data-testid="visit-notice-region">
      {said && (
        // The canvas's gestures and shortcuts leave it alone; toasts stack above it.
        <div ref={el} className="visit-notice" data-testid="visit-notice" data-toast-avoid data-editor-overlay>
          <span>{t("visits.notice")}</span>
          <a
            className="link-btn"
            href="privacy.html#visitor-counts"
            target="_blank"
            rel="noopener"
            data-testid="visit-notice-privacy"
          >
            {t("start.privacy")}
          </a>
          <button
            className="link-btn"
            onClick={() => {
              visitChoice.turnOff(true);
              notify(t("visits.isOff"));
            }}
            data-testid="visit-notice-off"
          >
            {t("visits.off")}
          </button>
          <button
            className="visit-notice-close"
            onClick={onClose}
            aria-label={t("common.close")}
            title={t("common.close")}
            data-testid="visit-notice-close"
          >
            <Glyph name="close" size={12} />
          </button>
        </div>
      )}
    </div>,
    document.querySelector("[data-toast-host]") ?? document.body,
  );
}

/**
 * Whether the line can be read and pressed right now: every line of its words and each of its controls is on the screen
 * with nothing over it. Asked of the page itself, so a panel, sheet or drawer nobody thought of here counts too.
 */
function isReadable(line: HTMLElement): boolean {
  if (document.visibilityState !== "visible" || line.closest("[inert]")) return false;
  const words = document.createRange();
  words.selectNodeContents(line.querySelector("span") ?? line);
  const points = [...words.getClientRects()].flatMap((r) =>
    [r.left + 2, (r.left + r.right) / 2, r.right - 2].map((x) => [x, (r.top + r.bottom) / 2]),
  );
  for (const control of line.querySelectorAll("a, button")) {
    const r = control.getBoundingClientRect();
    points.push([(r.left + r.right) / 2, (r.top + r.bottom) / 2]);
  }
  // Zoomed in, or with the keyboard up, only part of the page is on the screen.
  const { offsetLeft = 0, offsetTop = 0, width = innerWidth, height = innerHeight } = window.visualViewport ?? {};
  const onScreen = (x: number, y: number) =>
    x >= offsetLeft && x <= offsetLeft + width && y >= offsetTop && y <= offsetTop + height;
  return points.every(([x, y]) => onScreen(x, y) && line.contains(document.elementFromPoint(x, y)));
}

/**
 * What it stands above, and never covers: the canvas's bottom bars, as a toast does, and its zoom controls too. Not the
 * notice of an example's copy, which stands above the line: each above the other, they would climb for ever.
 */
const BARS = "[data-toast-avoid]:not(.example-copy-notice), .workbench-view-controls";

/** The gap to the canvas's side, and the widest the line gets: a small box rather than a strip across the diagram. */
const SIDE = 16;
const WIDEST = 400;

/** A canvas narrower than this has no room for it (nor for a toast: Toaster.tsx). */
const NARROWEST = 320;

/**
 * In the canvas's far corner, above its bottom bars and, on a phone, the tool rail below it. Between open side panels
 * that leave the canvas too narrow, in the middle of them all, as a toast is.
 */
function place(line: HTMLElement) {
  const host = (line.closest("[data-toast-host]") ?? document.body).getBoundingClientRect();
  const area = document.querySelector("[data-toast-area]")?.getBoundingClientRect() ?? host;
  const fits = area.width >= NARROWEST;
  const room = fits ? area : host;
  const [from, to] = [Math.max(room.left, host.left) + SIDE, Math.min(room.right, host.right) - SIDE];
  line.style.maxWidth = `${Math.round(Math.min(WIDEST, to - from))}px`;
  const { width, height } = line.getBoundingClientRect();
  const corner = getComputedStyle(line).direction === "rtl" ? from : to - width;
  const left = Math.round(fits ? corner : (from + to - width) / 2);
  line.style.left = `${left}px`;
  const bars = [...document.querySelectorAll(BARS)]
    .filter((bar) => bar !== line)
    .map((bar) => bar.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  const bottom = toastBottom({ left, right: left + width, height }, bars, window.innerHeight);
  line.style.bottom = `${Math.max(bottom, Math.round(window.innerHeight - host.bottom) + 10)}px`;
}
