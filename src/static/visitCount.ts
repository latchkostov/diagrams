import { asksNotToTrack, COUNT_SCRIPT, onlyTheVisit, SITE_HOSTS, type CountEvent } from "../visits/rules";

// The counting page's script: the only place Vercel's script loads. It runs in a hidden frame of its own, whose
// address is always /visit-count.html and whose referrer is empty, so the diagram's address (its query, a link's
// fragment, a room's key) isn't on the page that script reads, nor in the Referer header of what it sends.

type Command = ["beforeSend", (event: CountEvent) => CountEvent | null];

if (window.parent !== window && SITE_HOSTS.includes(location.hostname) && !asksNotToTrack()) {
  const page = window as Window & { va?: (...command: Command) => void; vaq?: Command[] };
  // Vercel's documented queue: the script runs these before it sends anything.
  page.va = (...command) => void (page.vaq ??= []).push(command);
  page.va("beforeSend", onlyTheVisit);
  const script = document.createElement("script");
  script.src = COUNT_SCRIPT;
  document.head.append(script);
}
