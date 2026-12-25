import { t } from "../i18n";
import { notify } from "../interop/ui/toast";

// These come a moment after what the person did, whose own message may offer something (Undo, clearing the AI
// conversation of a diagram made private): they wait for it.
const notice = { duration: 12_000, patient: true };

export const sayNoRoom = () => notify(t("versions.noRoom"), notice);
export const sayPrivate = (count: number) => notify(t("versions.removedPrivate", { count }), notice);
