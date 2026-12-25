import { useEffect } from "react";

// What arrives late in the Inspector (findings, a panel that finished loading) must not move the field a person is
// at. What they pressed or have focus in, or else what they scrolled to, keeps its place on screen: the body scrolls
// by as much as was added or removed above it. Where everything fits there is nothing to scroll, so the body gets room
// at its end, which goes again as the person scrolls back or the content grows. The browser's own scroll anchoring does nothing at the top of a
// scroller, where a panel starts, and Safari has none, so it's off here (inspector.css).

/** Keeps the person's place in `body`, a scroller, while what's in it changes. Returns how to stop. */
export function keepPlace(body: HTMLElement): () => void {
  let held: Element | undefined;
  /** Where `held` was in the content: only a change of the content moves it there, never scrolling. */
  let at = 0;
  const top = (el: Element) => el.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop;
  const shown = (el: Element | undefined | null): el is Element =>
    !!el && el !== body && body.contains(el) && el.getClientRects().length > 0;
  const hold = (el: Element | undefined | null) => {
    held = shown(el) ? el : undefined;
    if (held) at = top(held);
  };
  let room = 0;
  const setRoom = (px: number) => {
    room = Math.max(0, px);
    body.style.setProperty("--keep-room", `${room}px`);
  };
  const spare = () => body.scrollHeight - body.clientHeight - body.scrollTop;
  const check = () => {
    // It went, with a fix or another selection: nothing is left to keep in place.
    if (!shown(held)) return hold(document.activeElement);
    const moved = top(held) - at;
    if (Math.abs(moved) < 1) return;
    if (moved > spare()) {
      // More than enough first: some of it only fills what was blank below the content.
      setRoom(room + body.clientHeight + moved);
      setRoom(room - Math.floor(spare() - moved));
    }
    body.scrollTop += moved;
    at = top(held);
  };
  const pressed = (e: Event) => hold(e.target as Element);
  const scrolled = () => {
    if (room) setRoom(body.scrollTop ? room - Math.max(0, spare()) : 0);
    const box = body.getBoundingClientRect();
    const now = held?.getBoundingClientRect();
    if (shown(held) && now!.bottom > box.top && now!.top < box.bottom) return hold(held);
    // Somewhere else than where they typed or pressed: what they read there, unless it's the top again.
    hold(body.scrollTop ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height * 0.4) : undefined);
  };

  const sizes = new ResizeObserver(check);
  const watch = () => {
    for (const part of body.children) sizes.observe(part);
  };
  // At once, not at the next frame: a release that comes before it would still miss what was pressed.
  const parts = new MutationObserver(() => {
    check();
    watch();
  });
  watch();
  parts.observe(body, { childList: true, subtree: true });
  hold(document.activeElement);
  body.addEventListener("pointerdown", pressed, true);
  body.addEventListener("focusin", pressed);
  body.addEventListener("scroll", scrolled, { passive: true });
  return () => {
    setRoom(0);
    sizes.disconnect();
    parts.disconnect();
    body.removeEventListener("pointerdown", pressed, true);
    body.removeEventListener("focusin", pressed);
    body.removeEventListener("scroll", scrolled);
  };
}

/** The Inspector's own body. */
export function keepInspectorPlace(): (() => void) | undefined {
  const body = document.querySelector<HTMLElement>(".insp-body");
  return body ? keepPlace(body) : undefined;
}

/** For a connection's panel, whose content can arrive late. A component's names come before its settings: NodePanel. */
export const useKeepPlace = (): void => useEffect(keepInspectorPlace, []);
