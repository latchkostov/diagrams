import { t } from "../i18n/core";
import { formatList } from "../i18n/list";
import { formatNumber } from "../i18n/number";
import { getLocale } from "../i18n/core";
import { plainAnd, plainDuration, plainPercent } from "../i18n/plain";
import { explanationRate } from "../planning/format";
import { assignmentLabel } from "../stencils/brokerVocabulary";
import { formatRate } from "./context";
import { SYNC_CHAIN_MIN } from "./rules/syncChain";
import { SINGLE_POINT_BUSY } from "./rules/singlePoint";
import type { CheckFix, CheckFixOption, CheckRule, Finding, FindingEvidence } from "./types";
import type { FindingWords, FixWords, RouteGap } from "./words";

// The rules' findings and fixes in the person's language, from the descriptors the rules leave beside their English
// (src/checks/words.ts). In English every sentence here is the rule's own, word for word: presentation.test.ts.

/** "A", "A and B", "A, B and 2 more": the rules' listNames. */
function names(list: readonly string[]): string {
  return list.length > 2
    ? t("findings.namesMore", { first: list[0], second: list[1], count: list.length - 2 })
    : formatList([...list]);
}

/** "2.4k/s" in English, "2.400/s" elsewhere. */
function rate(perSec: number): string {
  return getLocale() === "en"
    ? formatRate(perSec)
    : t("cache.perSecond", { rate: formatNumber(perSec, { maximumFractionDigits: perSec < 10 ? 2 : 0 }) });
}

const missed = (gap: RouteGap) => ({
  gap: gap.route,
  types: gap.route === "some" ? names(gap.types.map((type) => t("findings.quoted", { name: type }))) : "",
});

export function presentRuleWords(rule: CheckRule): CheckRule {
  switch (rule.id) {
    case "dead-letter":
      return { ...rule, name: t("findings.deadLetterName"), about: t("findings.deadLetterAbout") };
    case "no-reader":
      return { ...rule, name: t("findings.noReaderName"), about: t("findings.noReaderAbout") };
    case "sync-cycle":
      return { ...rule, name: t("findings.cycleName"), about: t("findings.cycleAbout") };
    case "sync-chain":
      return {
        ...rule,
        name: t("findings.chainName"),
        about: t("findings.chainAbout", { count: SYNC_CHAIN_MIN }),
      };
    case "shared-database":
      return { ...rule, name: t("findings.databaseName"), about: t("findings.databaseAbout") };
    case "entry-gateway":
      return { ...rule, name: t("findings.gatewayName"), about: t("findings.gatewayAbout") };
    case "capacity":
      return { ...rule, name: t("findings.capacityName"), about: t("findings.capacityAbout") };
    case "hot-partition":
      return { ...rule, name: t("findings.hotKeyName"), about: t("findings.hotKeyAbout") };
    case "single-point":
      return {
        ...rule,
        name: t("findings.singleName"),
        about: t("findings.singleAbout", { percent: plainPercent(SINGLE_POINT_BUSY * 100) }),
      };
    case "secret-identity":
      return { ...rule, name: t("findings.identityName"), about: t("findings.identityAbout") };
    case "schema-registry":
      return { ...rule, name: t("findings.registryName"), about: t("findings.registryAbout") };
    case "dropped":
      return { ...rule, name: t("findings.droppedName"), about: t("findings.droppedAbout") };
    default:
      return rule;
  }
}

interface Words {
  title: string;
  message: string;
  rationale: string;
}

/** What a component gets and handles at the diagram's own rates. */
const loadWords = (w: Extract<FindingWords, { kind: "capacity" | "hot-partition" }>, rejected?: number) =>
  t("findings.capacity", {
    rates: !w.unset ? "own" : w.unset.all ? "all" : "some",
    rate: rate(w.unset?.rate ?? 0),
    offered: rate(w.offered),
    handles: String(w.capacity !== undefined),
    capacity: rate(w.capacity ?? 0),
    percent: plainPercent(w.percent ?? 0),
    managed: String(rejected !== undefined),
    rejected: explanationRate(rejected ?? 0, "req/s"),
  });

/** A hot key's finding. What can help is what Show capacity says, word for word. */
function hotKeyWords(w: Extract<FindingWords, { kind: "hot-partition" }>): Words {
  const { name, read } = w;
  const message = [
    loadWords(w),
    w.heldBack && t("findings.hotKeyHeldBack"),
    t("findings.hotKeyEven", { even: rate(w.even) }),
    read && t("planning.hotRead", { topic: name, gets: rate(read.gets), takes: rate(read.takes) }),
    w.scales && t("findings.hotKeyScales"),
    read?.keyFull ? t("planning.keyFull") : t("planning.hotKeyHelp"),
  ];
  return {
    title: t("findings.hotKeyTitle", { name }),
    message: message.filter(Boolean).join(" "),
    rationale: t("findings.hotKeyWhy"),
  };
}

/** The capacity finding's sentences: the load, then what sits idle, then how sure the numbers are. */
function capacityWords(w: Extract<FindingWords, { kind: "capacity" }>, f: Finding): Words {
  const assigned = f.brokerAssignment;
  const message = [
    w.database
      ? t("findings.capacityDatabase", {
          rates: !w.unset ? "own" : w.unset.all ? "all" : "some",
          rate: rate(w.unset?.rate ?? 0),
          offered: rate(w.offered),
          capacity: rate(w.capacity ?? 0),
          percent: plainPercent(w.percent ?? 0),
        })
      : loadWords(w, f.admissionRejection?.rate),
    assigned &&
      `${t("broker.assigned", { active: assigned.active, configured: assigned.configured })} · ${assignmentLabel(assigned.spec)}.`,
    w.idle && t("findings.capacityIdle", { idle: w.idle.replicas, replicas: w.idle.of }),
    w.estimate && t("findings.capacityEstimate"),
  ];
  return {
    title: t("findings.capacityTitle", { name: w.name }),
    message: message.filter(Boolean).join(" "),
    rationale: w.database ? t("findings.capacityDatabaseWhy") : t("findings.capacityWhy"),
  };
}

function findingWords(w: FindingWords, f: Finding): Words {
  switch (w.kind) {
    case "dead-letter": {
      const values = {
        name: w.failing.name,
        why: w.failing.rate !== undefined ? "rate" : "simulation",
        rate: plainPercent(Math.round((w.failing.rate ?? 0) * 100)),
        simulation: w.failing.simulation ?? "",
        more: w.failing.more,
        broker: w.broker,
        ...missed(w.gap),
      };
      if (w.policy === "redrive")
        return {
          title: t("findings.expireTitle"),
          message: t("findings.expire", {
            ...values,
            waits: String(!!w.redeliveryMs),
            wait: plainDuration(w.redeliveryMs ?? 0),
          }),
          rationale: t("findings.expireWhy"),
        };
      if (w.policy === "blocked")
        return {
          title: t("findings.blockedTitle"),
          message: t("findings.blocked", values),
          rationale: t("findings.blockedWhy"),
        };
      return w.policy === "skip"
        ? {
            title: t("findings.skippedTitle"),
            message: t("findings.skipped", { ...values, deliveries: w.deliveries }),
            rationale: t("findings.skippedWhy"),
          }
        : {
            title: t("findings.deadLetterName"),
            message: t("findings.lost", { ...values, deliveries: w.deliveries }),
            rationale: t("findings.lostWhy"),
          };
    }
    case "dead-letter-queue": {
      const skipped = String(w.policy === "skip");
      return {
        title:
          w.gap.route === "none"
            ? t("findings.noDeadLetterTitle", { broker: w.broker })
            : t("findings.someFailedTitle", { broker: w.broker, skipped }),
        message: t("findings.noDeadLetter", {
          consumers: names(w.consumers),
          skipped,
          deliveries: w.deliveries,
          broker: w.broker,
          ...missed(w.gap),
        }),
        rationale: w.policy === "skip" ? t("findings.skippedWhy") : t("findings.lostWhy"),
      };
    }
    case "dropped-broker":
      return {
        title: t("findings.droppedAtTitle", { broker: w.broker }),
        message: t("findings.droppedAt", {
          known: String(w.failing.length > 0),
          consumers: names(w.failing),
          cause: w.cause,
          broker: w.broker,
        }),
        rationale: t("findings.droppedWhy"),
      };
    case "dropped-node":
      return {
        title: t("findings.droppedToTitle", { requests: String(w.requests), name: w.name }),
        message: t("findings.droppedTo", { name: w.name }),
        rationale: t("findings.droppedWhy"),
      };
    case "dead-letters-unread":
      return {
        title: t("findings.pileUpTitle", { broker: w.broker }),
        message: t("findings.pileUp", { broker: w.broker }),
        rationale: t("findings.pileUpWhy"),
      };
    case "no-reader": {
      const values = { producers: names(w.producers), count: w.producers.length, broker: w.broker };
      return {
        title: t("findings.noReaderTitle", { broker: w.broker }),
        message: w.denied
          ? t("findings.noReaderDenied", { ...values, queue: String(w.queue), denied: w.denied })
          : w.queue
            ? t("findings.noReaderQueue", values)
            : t("findings.noReaderTopic", values),
        rationale:
          f.brokerRationale === "no-reader"
            ? t("broker.noReader")
            : w.queue
              ? t("findings.noReaderQueueWhy")
              : t("findings.noReaderTopicWhy"),
      };
    }
    case "sync-cycle": {
      const path = w.path.join(" → ");
      const message = w.services ? t("findings.cycleMany", { path, count: w.services }) : t("findings.cycle", { path });
      return {
        title: t("findings.cycleName"),
        message: w.deadlock ? `${message} ${t("waitChecks.deadlock")}` : message,
        rationale: t("findings.cycleWhy"),
      };
    }
    case "sync-chain":
      return {
        title: t("findings.chainTitle", { count: w.hops }),
        message: t("findings.chain", {
          path: w.path.join(" → "),
          count: w.services,
          head: w.head,
          tail: w.tail,
        }),
        rationale: t("findings.chainWhy"),
      };
    case "shared-database": {
      const { user, store, boundary } = w;
      const owner = names(w.owners);
      return w.owners.length === 1
        ? {
            title: t("findings.databaseTitle", { user, owner }),
            message: t("findings.database", { user, store, boundary, owner }),
            rationale: t("findings.databaseWhy"),
          }
        : {
            title: t("findings.databaseInTitle", { user, boundary }),
            message: t("findings.databaseIn", { user, store, boundary, owners: owner }),
            rationale: t("findings.databaseWhy"),
          };
    }
    case "entry-gateway": {
      const values = { clients: names(w.callers), count: w.callers.length, service: w.service };
      const message = t("findings.gateway", { ...values, door: w.door });
      return {
        title: t("findings.gatewayTitle", values),
        message: !w.manual
          ? message
          : `${message} ${w.manual === "settings" ? t("findings.gatewaySettings") : t("findings.gatewayShared")}`,
        rationale: t("findings.gatewayWhy"),
      };
    }
    case "outage": {
      const status = w.status;
      return {
        title: t("findings.outageTitle", { name: w.name, status }),
        message: t("findings.outage", {
          status,
          where: w.brokers.length ? "broker" : status === "paused" ? "wait" : "fail",
          brokers: plainAnd(w.brokers),
        }),
        rationale: t("findings.outageWhy"),
      };
    }
    case "capacity":
      return capacityWords(w, f);
    case "hot-partition":
      return hotKeyWords(w);
    case "single-point": {
      const busy = plainPercent(w.busy ?? 0);
      const entries = names(w.entries);
      const count = w.entries.length;
      const message = w.device
        ? w.busy !== undefined
          ? t("findings.singleDeviceBusy", { busy, entries, count })
          : t("findings.singleDevice", { entries, count })
        : w.busy !== undefined
          ? t("findings.singleBusy", { busy, entries, count })
          : t("findings.single", { entries, count });
      return {
        title: t("findings.singleTitle", { name: w.name }),
        message: w.enough ? message : `${message} ${t("findings.singleMore")}`,
        rationale: w.device ? t("findings.singleDeviceWhy") : t("findings.singleWhy"),
      };
    }
    case "secret-identity": {
      const count = w.services.length;
      const services = names(w.services);
      const message = t("findings.identity", {
        services,
        count,
        stores: names(w.stores),
        cloud: w.cloud ?? "other",
      });
      return {
        title: t("findings.identityTitle", { services, count }),
        message: !w.limit
          ? message
          : `${message} ${w.limit === "all" ? t("findings.identityByHand") : t("findings.identityShares")}`,
        rationale: t("findings.identityWhy"),
      };
    }
    case "schema-registry": {
      const formats = plainAnd(w.formats);
      const topics = w.moreTopics ? t("findings.topicsMore", { topic: w.topic, count: w.moreTopics }) : w.topic;
      const message = t("findings.registry", {
        topics,
        count: w.moreTopics + 1,
        formats,
        clients: w.writers.length ? (w.readers.length ? "both" : "writers") : w.readers.length ? "readers" : "none",
        writers: names(w.writers),
        readers: names(w.readers),
      });
      return {
        title: t("findings.registryTitle", { formats, topics }),
        message: w.manual ? `${message} ${t("findings.registryByHand")}` : message,
        rationale: t("findings.registryWhy"),
      };
    }
  }
}

function sizingLabel(changes: Extract<FixWords, { kind: "sizing" }>["changes"], fix: CheckFix): string {
  const broker = (at: number) => {
    const c = fix.brokerChanges![at];
    return t("broker.fix", { name: c.name, kind: assignmentLabel(c.spec), count: c.count });
  };
  // English says any number of changes after one "Set"; another language lists whole changes.
  if (getLocale() === "en")
    return (fix.brokerChanges ?? []).reduce((label, c, i) => label.replace(c.text, () => broker(i)), fix.label);
  const [a, b] = changes;
  if (changes.length === 2 && "replicas" in a && "partitions" in b)
    return t("findings.setBoth", { replicas: a.replicas, name: b.name, partitions: b.partitions });
  return formatList(
    changes.map((c) =>
      "replicas" in c
        ? t("findings.setReplicas", { count: c.replicas })
        : "partitions" in c
          ? t("findings.setPartitions", { name: c.name, count: c.partitions })
          : broker(c.broker),
    ),
  );
}

/** A fix's words: its label, the choice it needs first, and (for an option) its chip. */
function fixWords(w: FixWords, fix: CheckFix): { label: string; choice?: string; short?: string } {
  switch (w.kind) {
    case "add-dlq":
      return { label: t("findings.addDeadLetter") };
    case "give-up":
      return {
        label:
          t("findings.giveUpAfter", { count: w.count }) +
          (w.takeAll ? `. ${t("findings.takeAll", { name: w.takeAll })}` : ""),
      };
    case "add-registry":
      return { label: t("findings.addRegistry") };
    case "ha-pair":
      return { label: t("findings.makePair") };
    case "take-all":
      return { label: t("findings.takeAll", { name: w.name }) };
    case "through":
      return { label: t("findings.goThrough", { name: w.name }), short: w.name };
    case "in-front":
      return { label: t("findings.putInFront", { name: w.name }), short: w.name };
    case "ask":
      return { label: t("findings.askInstead", { name: w.name }) };
    case "message":
      return { label: t("findings.makeMessage", { name: w.name }) };
    case "reader":
      return {
        label: w.deadLetters ? t("findings.addReader") : t("findings.addConsumer"),
        choice: t("findings.pickReader", { name: w.name, id: w.id }),
      };
    case "replicas":
      return { label: t("findings.setReplicas", { count: w.to }) };
    case "size":
      return { label: t("findings.useSize", { size: w.size, model: w.model }) };
    case "sizing":
      return { label: sizingLabel(w.changes, fix) };
    case "identity": {
      const cloud = w.cloud ?? "other";
      return w.shared
        ? {
            label: t("findings.shareIdentity", { cloud }),
            short: w.cloud ? t("findings.oneIdentity") : t("findings.onePerCloud"),
          }
        : { label: t("findings.addIdentity", { cloud, count: w.count }) };
    }
  }
}

/** A fix with descriptors, worded; without them, as it was. */
export function presentFix(fix: CheckFix): CheckFix {
  const words = fix.words && fixWords(fix.words, fix);
  return {
    ...fix,
    ...(words ? { label: words.label, ...(words.choice !== undefined ? { choice: words.choice } : {}) } : {}),
    ...(fix.options
      ? {
          options: fix.options.map((o): CheckFixOption => {
            const w = o.words && fixWords(o.words, o);
            return w ? { ...o, label: w.label, short: w.short ?? w.label } : o;
          }),
        }
      : {}),
  };
}

export function presentFindingWords(f: Finding, words: FindingWords): Finding {
  return { ...f, ...findingWords(words, f), ...(f.fix ? { fix: presentFix(f.fix) } : {}) };
}

/** One count in words: "312 dropped in “Payments goes down”". Agents read evidenceText (src/checks/evidenceMerge.ts). */
export function presentEvidence(e: FindingEvidence): string {
  const values = { count: e.count, capped: String(!!e.capped), simulation: e.simulation };
  return e.what === "dropped" ? t("findings.evidenceDropped", values) : t("findings.evidenceUnread", values);
}
