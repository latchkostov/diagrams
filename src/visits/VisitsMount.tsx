import { useEffect, useState, type ComponentType } from "react";
import { whenIdle } from "../lib/lazyLoad";
import { withCatalogs } from "../i18n/surfaces";
import { countsHere } from "./site";

/** Well after the first view: nothing of this competes with the app's own start. */
const AFTER_START_MS = 3_000;

/** Startup's whole part in visitor counts. The rest downloads once the app is idle; if it can't, nothing happens. */
export function VisitsMount({ slug }: { slug: string }) {
  const [Notice, setNotice] = useState<ComponentType<{ slug: string }> | null>(null);
  useEffect(() => {
    if (!countsHere()) return;
    let live = true;
    const cancel = whenIdle(() => {
      withCatalogs(["visits"], import("./VisitNotice")).then(
        (m) => live && setNotice(() => m.VisitNotice),
        () => {},
      );
    }, AFTER_START_MS);
    return () => {
      live = false;
      cancel();
    };
  }, []);
  return Notice && <Notice slug={slug} />;
}
