import { loadOnce, retryOffer } from "../../lib/lazyLoad";

/**
 * What changes the diagram from the live view (a consumer or a dead-letter queue added, a capacity fix applied, inputs
 * saved), and the storm a menu starts, downloads when a panel, callout or menu that offers it opens, or when someone
 * first asks for one.
 */
type Edits = typeof import("../liveEdits");
let code: Edits | undefined;
const load = loadOnce(() => import("../liveEdits").then((m) => (code = m)));
type Edit = (m: Edits) => void;
/** What the download is for: the last press only, so pressing twice adds one. */
let wanted: Edit | undefined;
const offer = retryOffer();

/** An edit is on offer. A failure stays silent: asking for the edit says so, with Retry. */
export const preloadEdits = () => void load().catch(() => {});

/** Runs `edit`, now or once its code is here. A failed download offers Retry, for as long as Live is open. */
export function withEdits(edit: Edit): void {
  offer.withdraw();
  if (code) return edit(code);
  const loading = wanted;
  wanted = edit;
  if (loading) return;
  const take = () => {
    const last = wanted;
    wanted = undefined;
    return last;
  };
  load().then(
    (m) => take()?.(m),
    () => {
      const last = take();
      if (last) offer.make(() => withEdits(last));
    },
  );
}

/** Live is left: a download that ends after that changes nothing, and there is nothing to retry. */
export function forgetEdits(): void {
  wanted = undefined;
  offer.withdraw();
}
