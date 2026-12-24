import type { Placeholder } from "../../lib/lazyLoad";
import { LoadingFrame } from "./LoadingFrame";

/**
 * A dialog's stand-in while its code downloads: the same modal frame, so the page behind is inert and Esc
 * or Close cancel it (the dialog then never appears), saying it's loading; or, if the download failed,
 * saying so with Retry.
 */
export function loadingDialog<P extends { onClose: () => void }>(title: string | (() => string)): Placeholder<P> {
  return ({ onClose }, status) => (
    <LoadingFrame title={typeof title == "string" ? title : title()} onClose={onClose} status={status} />
  );
}
