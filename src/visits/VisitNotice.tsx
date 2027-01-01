import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Glyph } from "../interop/ui/glyphs";
import { toastBottom } from "../interop/ui/toastStack";
import { notify } from "../interop/ui/toast";
import { modalLayers } from "../lib/modalLayers";
import { t, useLocale } from "../i18n";
import { visitChoice } from "./choice";
import { countVisit, mayCount } from "./count";
import "./visitNotice.css";

/** How long the line stays on screen by itself. */
const SHOWN_MS = 12_000;
const TICK_MS = 250;

/**
 * Tells a visitor once that visits are counted, and counts this one only after that: when the line closes, by itself or
 * with ×. Turn off counts nothing, now or later. Somebody who leaves before then isn't counted and sees it next time.
 */
export function VisitNotice({ slug }: { slug: string }) {
  const [telling, setTelling] = useState(
    () => mayCount(slug) && visitChoice.get() === null && visitChoice.canRemember(),
  );
  const open = useRef(slug);
  useEffect(() => {
    open.current = slug;
  }, [slug]);
  // Told on an earlier visit, or just now. countVisit asks everything again at this moment.
  useEffect(() => {
    if (!telling) countVisit(open.current);
  }, [telling]);
  if (!telling) return null;
  return (
    <Line
      onTold={() => {
        // Another tab may have turned it off meanwhile; and a choice the browser won't keep counts nothing.
        if (visitChoice.get() !== "off") visitChoice.set("told");
        setTelling(false);
      }}
      onOff={() => {
        visitChoice.set("off");
        setTelling(false);
        notify(t("visits.isOff"));
      }}
    />
  );
}

function Line({ onTold, onOff }: { onTold: () => void; onOff: () => void }) {
  useLocale();
  const el = useRef<HTMLDivElement>(null);
  const told = useRef(onTold);
  useEffect(() => {
    told.current = onTold;
  });
  useLayoutEffect(() => {
    let shown = 0;
    const tick = () => {
      const line = el.current;
      if (!line) return;
      // Only time somebody could read it counts, and it doesn't go from under a pointer or the keyboard.
      const held = line.matches(":hover") || line.contains(document.activeElement);
      if (document.visibilityState === "visible" && !modalLayers.top && !held) shown += TICK_MS;
      if (shown >= SHOWN_MS) return told.current();
      if (!held) place(line);
    };
    if (el.current) place(el.current);
    const id = setInterval(tick, TICK_MS);
    return () => clearInterval(id);
  }, []);
  return createPortal(
    // The canvas's gestures and shortcuts leave it alone; toasts stack above it.
    <div
      ref={el}
      className="visit-notice"
      role="status"
      data-testid="visit-notice"
      data-toast-avoid
      data-editor-overlay
    >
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
      <button className="link-btn" onClick={onOff} data-testid="visit-notice-off">
        {t("visits.off")}
      </button>
      <button
        className="visit-notice-close"
        onClick={onTold}
        aria-label={t("common.close")}
        title={t("common.close")}
        data-testid="visit-notice-close"
      >
        <Glyph name="close" size={12} />
      </button>
    </div>,
    document.querySelector("[data-toast-host]") ?? document.body,
  );
}

/** What it stands above, and never covers: the canvas's bottom bars, as a toast does, and its zoom controls too. */
const BARS = "[data-toast-avoid], .workbench-view-controls";

/** Centred on the canvas, above its bottom bars and, on a phone, the tool rail below it. */
function place(line: HTMLElement) {
  const host = line.parentElement!.getBoundingClientRect();
  const area = document.querySelector("[data-toast-area]")?.getBoundingClientRect() ?? host;
  const width = Math.min(area.width, host.width);
  line.style.left = `${Math.round(area.left + area.width / 2)}px`;
  line.style.maxWidth = `${Math.round(width - 32)}px`;
  const bars = [...document.querySelectorAll(BARS)]
    .filter((bar) => bar !== line)
    .map((bar) => bar.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.height > 0);
  const bottom = toastBottom(line.getBoundingClientRect(), bars, window.innerHeight);
  line.style.bottom = `${Math.max(bottom, Math.round(window.innerHeight - host.bottom) + 10)}px`;
}
