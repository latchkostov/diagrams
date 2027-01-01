// Visitor counts (docs/research/visitor-analytics.md): what may be sent, and where. Shared by the app and the counting
// page (src/static/visitCount.ts), and free of imports, so either reads as the whole rule.

/** The only addresses that count visits. A copy served anywhere else, a preview and localhost never do. */
export const SITE_HOSTS: readonly string[] = ["www.livediagrams.dev", "livediagrams.dev"];

/** The one address ever sent: no query, no fragment, whatever the person has open. */
export const COUNTED_URL = "https://www.livediagrams.dev/";

/** Pages that count as a visit, all of them as COUNTED_URL. Any other path isn't counted. */
const COUNTED_PATHS: readonly string[] = ["/", "/index.html"];
export const isCountedPath = (pathname: string): boolean => COUNTED_PATHS.includes(pathname);

/** Vercel's script, from this site's own origin. Not the unique path Vercel makes to get past ad blockers. */
export const COUNT_SCRIPT = "/_vercel/insights/script.js";

interface Signals {
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
}

/** The browser sends Do Not Track or Global Privacy Control. */
export function asksNotToTrack(nav: Signals = navigator, win: Signals = window as Signals): boolean {
  const dnt = nav.doNotTrack ?? win.doNotTrack;
  return dnt === "1" || dnt === "yes" || nav.globalPrivacyControl === true;
}

export interface CountEvent {
  type: string;
  url: string;
}

/** What Vercel's script may send: a page view of COUNTED_URL, built from scratch. Every other event is dropped. */
export const onlyTheVisit = (event: CountEvent): CountEvent | null =>
  event.type === "pageview" ? { type: "pageview", url: COUNTED_URL } : null;
