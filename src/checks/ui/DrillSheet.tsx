import { useEffect, useRef, useState } from "react";
import { t, useLocale } from "../../i18n";
import type { DiagramFile } from "../../model/types";
import { DrillSheetDialog } from "../../report/lazyDrillSheetDialog";
import type { OutageOutcome } from "../outagePlan";

// The button for it, in the open row of What breaks first?. The dialog and the sheet load when it's pressed.

export interface DrillSheetProps {
  outcome: OutageOutcome;
  /** The boundary the row names with it. */
  within?: string;
  /** The ranking's traffic: a saved simulation's id, or null for the diagram's own rates. */
  traffic: string | null;
  /** The ranking is about an older diagram than what's on the canvas. */
  stale: boolean;
  /** The diagram at this moment, or undefined when the ranking is no longer about it. */
  current(): DiagramFile | undefined;
}

export function DrillSheet({ outcome, within, traffic, stale, current }: DrillSheetProps) {
  useLocale();
  const [diagram, setDiagram] = useState<DiagramFile>();
  const button = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // The dialog gives the focus back to the button, which can't take it once the diagram has changed: then its row does.
  useEffect(() => {
    if (wasOpen.current && !diagram && button.current?.disabled)
      button.current.closest("li")?.querySelector<HTMLElement>("[data-breaks-head]")?.focus();
    wasOpen.current = !!diagram;
  }, [diagram]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn checks-breaks-play"
        data-testid={`checks-breaks-sheet-${outcome.node}`}
        aria-haspopup="dialog"
        // Somebody else's edit may come while the dialog is open: focus comes back to this button then too.
        disabled={stale && !diagram}
        title={stale ? t("whatBreaks.playStale") : t("whatBreaks.drillSheetHint")}
        onPointerEnter={DrillSheetDialog.preload}
        onClick={() => setDiagram(current())}
      >
        {t("whatBreaks.drillSheet")}
      </button>
      {diagram && (
        <DrillSheetDialog
          {...{ diagram, outcome, within, traffic }}
          changed={stale}
          onClose={() => setDiagram(undefined)}
        />
      )}
    </>
  );
}
