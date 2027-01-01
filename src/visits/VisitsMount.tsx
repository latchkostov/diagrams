import { useLayoutEffect, useState, type ComponentType } from "react";
import { whenIdle } from "../lib/lazyLoad";
import { usePrivacyFlags } from "../lib/usePrivacy";
import { withCatalogs } from "../i18n/surfaces";
import { visitChoice } from "./choice";
import { asksNotToTrack } from "./rules";
import { countsHere } from "./site";

/** Well after the first view: nothing of this competes with the app's own start. */
const AFTER_START_MS = 3_000;

/**
 * Startup's whole part in visitor counts. Where nothing may be counted, nothing more downloads; else the rest does once
 * the app is idle, and if it can't, nothing happens. A diagram that is Private, or becomes so, takes it all away before
 * the next paint: no outside script runs beside one (docs/PRIVACY-AUDIT.md, finding 3).
 */
export function VisitsMount({ slug, presenting }: { slug: string; presenting: boolean }) {
  const { private: isPrivate, localOnly } = usePrivacyFlags(slug);
  const allowed = !presenting && !isPrivate && !localOnly && !asksNotToTrack() && countsHere();
  const [Notice, setNotice] = useState<ComponentType | null>(null);
  useLayoutEffect(() => {
    if (!allowed) return;
    let live = true;
    let stop = () => {};
    const cancel = whenIdle(() => {
      const choice = visitChoice.get();
      if (choice === "told")
        import("./count").then(
          (m) => {
            if (!live) return;
            stop = m.stopCounting;
            m.countVisit();
          },
          () => {},
        );
      else if (choice === null && visitChoice.canRemember())
        withCatalogs(["visits"], import("./VisitNotice")).then(
          (m) => live && setNotice(() => m.VisitNotice),
          () => {},
        );
    }, AFTER_START_MS);
    return () => {
      live = false;
      cancel();
      stop();
    };
  }, [allowed]);
  return allowed && Notice && <Notice />;
}
