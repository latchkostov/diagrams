import type { Placeholder } from "../../lib/lazyLoad";
import { Dialog } from "./Dialog";
import { t } from "../../i18n";

/**
 * A dialog's stand-in while its code downloads: the same modal frame, so the page behind is inert and Esc
 * or Close cancel it (the dialog then never appears), saying it's loading; or, if the download failed,
 * saying so with Retry.
 */
export function loadingDialog<P extends { onClose: () => void }>(title: string | (() => string)): Placeholder<P> {
  return ({ onClose }, { failed, retry }) => (
    <Dialog
      title={typeof title == "string" ? title : title()}
      testId="lazy-dialog"
      onClose={onClose}
      footer={
        failed && (
          <>
            <button className="btn" onClick={onClose} data-testid="lazy-dialog-cancel">
              {t("common.close")}
            </button>
            <button className="btn btn-primary" onClick={retry} data-testid="lazy-dialog-retry">
              {t("common.retry")}
            </button>
          </>
        )
      }
    >
      {failed ? (
        <p role="alert" data-testid="lazy-dialog-error">
          {t("fileDialog.loadFailed")}
        </p>
      ) : (
        <p role="status" className="ix-lazy-status" data-testid="lazy-dialog-loading">
          {t("common.loading")}
        </p>
      )}
    </Dialog>
  );
}
