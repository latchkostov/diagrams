import { LoadingFrame } from "../interop/ui/LoadingFrame";
import { t } from "../i18n";
import type { LoadStatus } from "../lib/lazyLoad";

/** Keep the real modal boundary, cancellation and Retry outside the downloaded writer. */
export const SequenceLoading = (props: { onClose(): void; status: LoadStatus }) => (
  <LoadingFrame title={t("planning.sequence.title")} {...props} />
);

/** The same for Record video: a click before its code is in, or after its download failed, still opens something. */
export const RecorderLoading = (props: { onClose(): void; status: LoadStatus }) => (
  <LoadingFrame title={t("recorder.title")} {...props} />
);
