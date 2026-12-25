import { msg } from "../i18n";
import type { PatternId } from "./catalog";

/**
 * What finds a pattern: its title and the words people type for the problem it solves. The drawer's search and Ctrl+K
 * read these; the patterns themselves (./catalog.ts) and what is said about them (./about.ts) load when one is shown.
 */
export const patternMetadata: readonly { id: PatternId; title: () => string; words: () => string }[] = [
  { id: "load-levelling", title: msg("pattern.loadLevelling.title"), words: msg("pattern.loadLevelling.words") },
  { id: "dead-letter-queue", title: msg("pattern.deadLetterQueue.title"), words: msg("pattern.deadLetterQueue.words") },
  { id: "outbox", title: msg("pattern.outbox.title"), words: msg("pattern.outbox.words") },
  {
    id: "publish-subscribe",
    title: msg("pattern.publishSubscribe.title"),
    words: msg("pattern.publishSubscribe.words"),
  },
  { id: "saga", title: msg("pattern.saga.title"), words: msg("pattern.saga.words") },
  { id: "cache-aside", title: msg("pattern.cacheAside.title"), words: msg("pattern.cacheAside.words") },
  { id: "circuit-breaker", title: msg("pattern.circuitBreaker.title"), words: msg("pattern.circuitBreaker.words") },
  { id: "rate-limiter", title: msg("pattern.rateLimiter.title"), words: msg("pattern.rateLimiter.words") },
  {
    id: "autoscaled-workers",
    title: msg("pattern.autoscaledWorkers.title"),
    words: msg("pattern.autoscaledWorkers.words"),
  },
  { id: "cqrs", title: msg("pattern.cqrs.title"), words: msg("pattern.cqrs.words") },
  { id: "strangler", title: msg("pattern.strangler.title"), words: msg("pattern.strangler.words") },
  { id: "failover", title: msg("pattern.failover.title"), words: msg("pattern.failover.words") },
];
export const patternTitle = (id: PatternId) => patternMetadata.find((p) => p.id === id)!.title();
/** What search reads beside the title: the id too, so that the English name finds it in every language. */
export const patternWords = (p: (typeof patternMetadata)[number]) =>
  `${p.words()} ${p.id.replaceAll("-", " ")} pattern`;
