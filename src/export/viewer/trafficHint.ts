// "Nothing is sending traffic yet." in an exported file (src/live/session/useTrafficHint.tsx): without the offer to add
// some, which needs an editor.

import { t } from "../../i18n";
import type { LiveSessionState } from "../../live/session/useLiveSessionState";

export const useTrafficHint = ({ session: { state } }: { session: Pick<LiveSessionState, "state"> }) =>
  !state.simulation && state.traffic && !Object.values(state.snapshot.nodes).some((node) => node.role === "source")
    ? t("trafficOffer.none")
    : null;
