import { isCountedPath, SITE_HOSTS } from "./rules";

declare const __VISITOR_COUNTS__: boolean;

/** Fixed at build time (scripts/visitor-counts.ts, the one switch): false drops everything behind it from the build. */
export const VISITOR_COUNTS = __VISITOR_COUNTS__;

/** Whether visits are counted on this page at all: livediagrams.dev's own app, never an embed or a frame. */
export const countsHere = (at: Location = location, framed = window.top !== window): boolean =>
  VISITOR_COUNTS &&
  !framed &&
  at.protocol === "https:" &&
  SITE_HOSTS.includes(at.hostname) &&
  isCountedPath(at.pathname) &&
  !new URLSearchParams(at.search).has("embed");
