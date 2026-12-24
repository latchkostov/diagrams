import { useState } from "react";
import { t } from "../../i18n";
import type { LoadStatus } from "../../lib/lazyLoad";
import { Dialog } from "./Dialog";

/**
 * A dialog's frame while its code downloads, or after that failed (`loadingDialog`). From the first failure on it keeps
 * its buttons, with Retry unavailable while it tries again: the frame keeps its size, so the second click of a
 * double-click can't land on the backdrop and close it. The frame takes the keyboard, so Escape and Tab stay its own.
 */
export function LoadingFrame({
  title,
  onClose,
  status: { failed, retry },
}: {
  title: string;
  onClose: () => void;
  status: LoadStatus;
}) {
  const [offered, setOffered] = useState(failed);
  if (failed && !offered) setOffered(true);
  return (
    <Dialog
      title={title}
      testId="lazy-dialog"
      onClose={onClose}
      footer={
        offered && (
          <>
            <button className="btn" onClick={onClose} data-testid="lazy-dialog-cancel">
              {t("common.close")}
            </button>
            <button
              className="btn btn-primary"
              aria-disabled={!failed}
              onClick={(e) => {
                if (!failed) return;
                e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();
                retry();
              }}
              data-testid="lazy-dialog-retry"
            >
              {t("common.retry")}
            </button>
          </>
        )
      }
    >
      {failed ? (
        <p key="error" role="alert" data-testid="lazy-dialog-error">
          {t("fileDialog.loadFailed")}
        </p>
      ) : (
        <p key="loading" role="status" className="ix-lazy-status" data-testid="lazy-dialog-loading">
          {t("common.loading")}
        </p>
      )}
    </Dialog>
  );
}
