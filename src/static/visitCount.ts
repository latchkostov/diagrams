import { visitChoice } from "../visits/choice";
import {
  asksNotToTrack,
  COUNT_SCRIPT,
  isCountSent,
  onlyTheVisit,
  openedByTheApp,
  type CountEvent,
} from "../visits/rules";

// The counting page's script: the only place Vercel's script loads. It runs in a hidden frame of its own, whose
// address is always /visit-count.html and whose referrer is empty, so the diagram's address (its query, a link's
// fragment, a room's key) isn't on the page that script reads, nor in the Referer header of what it sends.
// The headers (scripts/security-headers.ts) keep other sites from framing it; this refuses them as well.

type Command = ["beforeSend", (event: CountEvent) => CountEvent | null];

function parentAddress(): string | null {
  try {
    return window.parent !== window && window.parent === window.top ? window.parent.location.href : null;
  } catch {
    return null; // Another site's.
  }
}

/** Asked again as it sends: turned off in the meantime, nothing goes out. */
const mayCount = () => visitChoice.get() === "told" && !asksNotToTrack();

if (openedByTheApp({ href: location.href, referrer: document.referrer, parent: parentAddress() }) && mayCount()) {
  const page = window as Window & { va?: (...command: Command) => void; vaq?: Command[] };
  // Vercel's documented queue: the script runs these before it sends anything.
  page.va = (...command) => void (page.vaq ??= []).push(command);
  page.va("beforeSend", (event) => (mayCount() ? onlyTheVisit(event) : null));
  // Sent, or never to be: the frame goes, and the script with it.
  const done = () => window.frameElement?.remove();
  new PerformanceObserver((list) => {
    if (list.getEntries().some((entry) => isCountSent(entry.name))) done();
  }).observe({ type: "resource" });
  const script = document.createElement("script");
  script.src = COUNT_SCRIPT;
  script.onerror = done;
  document.head.append(script);
}
