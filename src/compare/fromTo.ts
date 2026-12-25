import { getLocale, t } from "../i18n";
import { isRtl } from "../i18n/preferences";
import { isolate } from "../live/bidi";

// "3 → 5" and "Orders → Invoices", in the direction the page is read in. In Arabic the arrow points left; the whole
// is set right to left explicitly, so it reads the same in a tooltip, or pasted into a page in another language.

/** Hebrew, Arabic and the scripts beside them. */
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/;

/** Whether this text can be read in the wrong order without its direction marks. */
export const needsMarks = (text: string) => isRtl(getLocale()) || RIGHT_TO_LEFT.test(text);

export function fromTo(before: string, after: string): string {
  const own = (s: string) => (needsMarks(s) ? isolate(s) : s);
  const rtl = isRtl(getLocale());
  const text = t("compare.fromTo", { before: own(before), arrow: rtl ? "←" : "→", after: own(after) });
  return rtl ? `\u2067${text}\u2069` : text;
}
