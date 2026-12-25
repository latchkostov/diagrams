import type { ConfigSetting } from "../model/relations";
import { t } from "./index";

// Beside ./chrome.ts, not in it: only the settings card and the inspector say this, and both load after the canvas.

/** "4 settings · 2 secret", "1 setting", or undefined when there are none. */
export function settingsWords(settings: readonly ConfigSetting[]): string | undefined {
  const count = settings.length;
  const secret = settings.filter((s) => s.secret).length;
  if (!count) return undefined;
  return secret ? t("edge.settingsSecret", { count, secret }) : t("edge.settings", { count });
}
