// Visitor counts (docs/research/visitor-analytics.md): what may be sent, and where. Shared by the app and the counting
// page (src/static/visitCount.ts), and free of imports, so either reads as the whole rule.

/** The only addresses that count visits. A copy served anywhere else, a preview and localhost never do. */
export const SITE_HOSTS: readonly string[] = ["www.livediagrams.dev", "livediagrams.dev"];

/** The one address ever sent: no query, no fragment, whatever the person has open. */
export const COUNTED_URL = "https://www.livediagrams.dev/";

/** Pages that count as a visit, all of them as COUNTED_URL. Any other path isn't counted. */
const COUNTED_PATHS: readonly string[] = ["/", "/index.html"];
export const isCountedPath = (pathname: string): boolean => COUNTED_PATHS.includes(pathname);

/** The counting page (src/static/visitCount.ts), always at exactly this address. */
export const COUNT_PATH = "/visit-count.html";

/** Vercel's script, from this site's own origin. Not the unique path Vercel makes to get past ad blockers. */
export const COUNT_SCRIPT = "/_vercel/insights/script.js";

/** A request of Vercel's script that isn't the script itself: the count, sent. */
export const isCountSent = (url: string): boolean =>
  /^\/_vercel\/insights\/./.test(new URL(url).pathname) && new URL(url).pathname !== COUNT_SCRIPT;

interface Frame {
  href: string;
  referrer: string;
  /** The address of the page around it: null when it's another site's, when there is none, or when that is framed too. */
  parent: string | null;
}

/**
 * Whether the counting page was opened by our own app, as the app opens it. Any page on the web can ask for its address,
 * and it must not count for them: nobody was told there, and what they add to the address would reach Vercel.
 */
export function openedByTheApp({ href, referrer, parent }: Frame): boolean {
  if (parent === null || referrer !== "") return false;
  const { protocol, hostname, origin, pathname, searchParams } = new URL(parent);
  return (
    protocol === "https:" &&
    SITE_HOSTS.includes(hostname) &&
    isCountedPath(pathname) &&
    !searchParams.has("embed") &&
    href === origin + COUNT_PATH
  );
}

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
