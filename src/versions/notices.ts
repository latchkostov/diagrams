import { t } from "../i18n";
import { notify } from "../interop/ui/toast";

export const sayNoRoom = () => notify(t("versions.noRoom"), { duration: 12_000 });
export const sayPrivate = (count: number) => notify(t("versions.removedPrivate", { count }), { duration: 12_000 });
