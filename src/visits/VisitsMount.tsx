import { useLayoutEffect, useState, useSyncExternalStore, type ComponentType } from "react";
import type { View } from "../lib/urlState";
import { useCapacityOverlay } from "../live/capacityOverlay";
import { paletteHost } from "../palette/host";
import { whenIdle } from "../lib/lazyLoad";
import { usePrivacyFlags } from "../lib/usePrivacy";
import { withCatalogs } from "../i18n/surfaces";
import { visitChoice, visitState } from "./choice";
import { countsHere } from "./site";

/** Well after the first view: nothing of this competes with the app's own start. */
const AFTER_START_MS = 3_000;

interface Props {
  slug: string;
  view: View;
  presenting: boolean;
}

/** Startup's whole part in visitor counts. Where none are made, it runs no hook and subscribes to nothing. */
export function VisitsMount(props: Props) {
  return countsHere() && <Visits {...props} />;
}

/**
 * Where nothing may be counted, nothing more downloads; else the rest does once the app is idle, and if it can't, nothing
 * happens. A diagram that is Private, or becomes so, takes it all away before the next paint: no outside script runs
 * beside one (docs/PRIVACY-AUDIT.md, finding 3).
 */
function Visits({ slug, view, presenting }: Props) {
  const { private: isPrivate, localOnly } = usePrivacyFlags(slug);
  const off = useSyncExternalStore(visitChoice.subscribe, visitChoice.isOff);
  const plain = usePlainView(view);
  const allowed = !presenting && !isPrivate && !localOnly && !off;
  const [Notice, setNotice] = useState<ComponentType<{ shown: boolean }> | null>(null);
  useLayoutEffect(() => {
    if (!allowed) return;
    let live = true;
    let stop = () => {};
    const cancel = whenIdle(() => {
      const { state } = visitState();
      if (state === "told")
        import("./count").then(
          (m) => {
            if (!live) return;
            stop = m.stopCounting;
            m.countVisit();
          },
          () => {},
        );
      else if (state === "ask")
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
  return allowed && Notice && <Notice shown={plain} />;
}

const isEditing = () => {
  const { canvas } = paletteHost.get();
  return !!canvas && !canvas.live;
};

/**
 * Where the line may show: the stencil gallery and plain editing. Live has its narration, transport and legends along the
 * bottom, and the capacity colours have their own callout; the line waits rather than dodge each of them.
 */
function usePlainView(view: View): boolean {
  const editing = useSyncExternalStore(paletteHost.subscribe, isEditing);
  const capacity = useCapacityOverlay();
  return view === "gallery" || (view === "canvas" && editing && !capacity);
}
