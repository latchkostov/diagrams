import { useState } from "react";
import { t } from "../i18n";
import { CompareDialog } from "../interop/ui/lazyDialogs";
import { shopAfter, shopBefore } from "./compareFixture";

/** The version comparison over a small shop with one of each kind of change. */
export function CompareLab() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" className="btn" onClick={() => setOpen(true)} data-testid="compare-lab-open">
        {t("file.compare")}
      </button>
      {open && (
        <CompareDialog
          diagram={shopAfter}
          slug="compare-lab"
          documentId="compare-lab"
          pair={{
            older: { diagram: shopBefore, name: "online-shop.diagram.json" },
            newer: { diagram: shopAfter, name: shopAfter.title },
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}
