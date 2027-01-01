import { useId, useState } from "react";
import { t, useLocale } from "../../i18n";
import { withCatalogs } from "../../i18n/surfaces";
import { lazyComponent } from "../../lib/lazyLoad";
import { shownShare, type OutageOutcome } from "../outagePlan";
import type { HelpListProps } from "./HelpList";

// The button for it, in the open row of What breaks first?. What it opens loads then (./HelpList.tsx).

const HelpList = lazyComponent<HelpListProps>(
  () =>
    withCatalogs(
      ["whatHelps"],
      import("./HelpList").then((m) => m.HelpList),
    ),
  (_props, { failed, retry }) =>
    failed ? (
      <p className="checks-breaks-note" role="alert" data-testid="checks-help-failed">
        {t("fileDialog.loadFailed")}{" "}
        <button type="button" className="link-btn" data-testid="checks-help-retry" onClick={retry}>
          {t("common.retry")}
        </button>
      </p>
    ) : null,
);

/** One component that was down, with a share of the traffic to win back: a boundary's outage has no one setting to change. */
const askable = (o: OutageOutcome) => !o.boundary && !o.connection && shownShare(o) > 0;

export function WhatHelps(p: HelpListProps) {
  useLocale();
  const id = useId();
  const [open, setOpen] = useState(false);
  if (!askable(p.outcome)) return null;
  return (
    <>
      <button
        type="button"
        className="btn checks-breaks-play"
        data-testid={`checks-breaks-help-${p.outcome.node}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={p.stale && !open}
        title={p.stale && !open ? t("whatBreaks.playStale") : t("whatBreaks.helpHint")}
        onPointerEnter={HelpList.preload}
        onClick={() => setOpen(!open)}
      >
        {t("whatBreaks.help")}
      </button>
      {open && (
        <div id={id} className="checks-help-slot">
          <HelpList {...p} />
        </div>
      )}
    </>
  );
}
