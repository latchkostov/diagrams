import { msg } from "../i18n";
import type { PatternId } from "./catalog";

interface About {
  what: () => string;
  cost: () => string;
  /** One thing to do in Live, which patterns.play.test.ts does too. */
  try: () => string;
  /** The primary source: whoever described it first, or its reference page. */
  source: string;
  url: string;
}

export const patternAbout: Record<PatternId, About> = {
  "load-levelling": {
    what: msg("patternAbout.loadLevelling.what"),
    cost: msg("patternAbout.loadLevelling.cost"),
    try: msg("patternAbout.loadLevelling.try"),
    source: "Azure Architecture Center",
    url: "https://learn.microsoft.com/en-us/azure/architecture/patterns/queue-based-load-leveling",
  },
  "dead-letter-queue": {
    what: msg("patternAbout.deadLetterQueue.what"),
    cost: msg("patternAbout.deadLetterQueue.cost"),
    try: msg("patternAbout.deadLetterQueue.try"),
    source: "Enterprise Integration Patterns",
    url: "https://www.enterpriseintegrationpatterns.com/patterns/messaging/DeadLetterChannel.html",
  },
  outbox: {
    what: msg("patternAbout.outbox.what"),
    cost: msg("patternAbout.outbox.cost"),
    try: msg("patternAbout.outbox.try"),
    source: "microservices.io",
    url: "https://microservices.io/patterns/data/transactional-outbox.html",
  },
  "publish-subscribe": {
    what: msg("patternAbout.publishSubscribe.what"),
    cost: msg("patternAbout.publishSubscribe.cost"),
    try: msg("patternAbout.publishSubscribe.try"),
    source: "Enterprise Integration Patterns",
    url: "https://www.enterpriseintegrationpatterns.com/patterns/messaging/PublishSubscribeChannel.html",
  },
  saga: {
    what: msg("patternAbout.saga.what"),
    cost: msg("patternAbout.saga.cost"),
    try: msg("patternAbout.saga.try"),
    source: "Garcia-Molina and Salem, 1987",
    url: "https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf",
  },
  "cache-aside": {
    what: msg("patternAbout.cacheAside.what"),
    cost: msg("patternAbout.cacheAside.cost"),
    try: msg("patternAbout.cacheAside.try"),
    source: "Azure Architecture Center",
    url: "https://learn.microsoft.com/en-us/azure/architecture/patterns/cache-aside",
  },
  "circuit-breaker": {
    what: msg("patternAbout.circuitBreaker.what"),
    cost: msg("patternAbout.circuitBreaker.cost"),
    try: msg("patternAbout.circuitBreaker.try"),
    source: "Martin Fowler",
    url: "https://martinfowler.com/bliki/CircuitBreaker.html",
  },
  "rate-limiter": {
    what: msg("patternAbout.rateLimiter.what"),
    cost: msg("patternAbout.rateLimiter.cost"),
    try: msg("patternAbout.rateLimiter.try"),
    source: "Azure Architecture Center",
    url: "https://learn.microsoft.com/en-us/azure/architecture/patterns/throttling",
  },
  "autoscaled-workers": {
    what: msg("patternAbout.autoscaledWorkers.what"),
    cost: msg("patternAbout.autoscaledWorkers.cost"),
    try: msg("patternAbout.autoscaledWorkers.try"),
    source: "Enterprise Integration Patterns",
    url: "https://www.enterpriseintegrationpatterns.com/patterns/messaging/CompetingConsumers.html",
  },
  cqrs: {
    what: msg("patternAbout.cqrs.what"),
    cost: msg("patternAbout.cqrs.cost"),
    try: msg("patternAbout.cqrs.try"),
    source: "Martin Fowler",
    url: "https://martinfowler.com/bliki/CQRS.html",
  },
  strangler: {
    what: msg("patternAbout.strangler.what"),
    cost: msg("patternAbout.strangler.cost"),
    try: msg("patternAbout.strangler.try"),
    source: "Martin Fowler",
    url: "https://martinfowler.com/bliki/StranglerFigApplication.html",
  },
  failover: {
    what: msg("patternAbout.failover.what"),
    cost: msg("patternAbout.failover.cost"),
    try: msg("patternAbout.failover.try"),
    source: "Site Reliability Engineering, Google",
    url: "https://sre.google/sre-book/load-balancing-datacenter/",
  },
};
