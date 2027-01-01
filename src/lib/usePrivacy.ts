import { useEffect, useState } from "react";
import { DIAGRAMS_CHANGED, getPrivacyFlags, type PrivacyFlags } from "./diagramIO";

/** Asks the canvas to confirm turning Private off (the badge beside the title; the App shows the dialog). */
export const PRIVACY_REQUEST = "diagrams:privacy-request";

const same = (a: PrivacyFlags, b: PrivacyFlags) =>
  !!a.localOnly === !!b.localOnly && !!a.private === !!b.private && !!a.onDevice === !!b.onDevice;

/** A diagram's privacy provenance, re-read whenever the library or a slot changes (here or in another tab). */
export function usePrivacyFlags(slug: string): PrivacyFlags {
  const [flags, setFlags] = useState(() => getPrivacyFlags(slug));
  const [shownFor, setShownFor] = useState(slug);
  if (shownFor !== slug) {
    setShownFor(slug);
    setFlags(getPrivacyFlags(slug));
  }
  useEffect(() => {
    let last: PrivacyFlags | undefined;
    const update = () => {
      const next = getPrivacyFlags(slug);
      // Every save arrives here. Setting the same flags again isn't free: React keeps the update queued at its own
      // priority, and the component's next urgent render needs a second, empty one to drop it.
      if (last && same(last, next)) return;
      last = next;
      setFlags((prev) => (same(prev, next) ? prev : next));
    };
    update();
    // Another tab's entry changes arrive as DIAGRAMS_CHANGED too (diagramIO bridges the storage event).
    window.addEventListener(DIAGRAMS_CHANGED, update);
    return () => window.removeEventListener(DIAGRAMS_CHANGED, update);
  }, [slug]);
  return flags;
}
