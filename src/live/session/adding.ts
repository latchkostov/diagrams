import { loadOnce, retryOffer } from "../../lib/lazyLoad";

/** What adds a consumer or a dead-letter queue downloads when someone first asks for one. */
const load = loadOnce(() => import("../addConsumer"));
type Adding = (m: typeof import("../addConsumer")) => void;
/** What the download is for: the last press only, so pressing twice adds one. */
let wanted: Adding | undefined;
const offer = retryOffer();

/** Runs `add` once its code is here. A failed download offers Retry, for as long as Live is open. */
export function withAdding(add: Adding): void {
  offer.withdraw();
  const loading = wanted;
  wanted = add;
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
      if (last) offer.make(() => withAdding(last));
    },
  );
}

/** Live is left: a download that ends after that adds nothing, and there is nothing to retry. */
export function forgetAdding(): void {
  wanted = undefined;
  offer.withdraw();
}
