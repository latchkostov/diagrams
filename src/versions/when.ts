import { getLocale, t } from "../i18n";

const DAY = 86_400_000;
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** "Today, 14:05", "Yesterday, 17:42", "Mon, 21 Dec, 09:10": a version's date, as the person's language writes it. */
export function formatWhen(at: number, now = Date.now()): string {
  const locale = getLocale();
  const then = new Date(at);
  const time = then.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  // Rounded: a day with a clock change has 23 or 25 hours.
  const days = Math.round((midnight(at) - midnight(now)) / DAY);
  if (days === 0 || days === -1) {
    const day = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(days, "day");
    return t("versions.when", { day: day.charAt(0).toLocaleUpperCase(locale) + day.slice(1), time });
  }
  const day = then.toLocaleDateString(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(then.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" }),
  });
  return t("versions.when", { day, time });
}
