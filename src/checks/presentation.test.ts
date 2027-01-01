import { afterEach, expect, it } from "vitest";
import { catalogs } from "virtual:i18n/catalogs";
import { state, type Catalog } from "../i18n/core";
import { planningP3Fixture } from "../lab/planningP3Fixture";
import { runChecks, RULES } from "./run";
import { droppedFinding } from "./rules/dropped";
import { evidenceText } from "./evidenceMerge";
import { buildContext } from "./context";
import { presentFinding, presentRule } from "./presentation";
import { presentEvidence } from "./rulePresentation";
import type { CheckRuleId, Finding } from "./types";
import type { DiagramFile, DiagramNode } from "../model/types";

afterEach(() => {
  state.l = "en";
  state.c = undefined;
});

it("the new rules' About text translates without changing their agent-facing English", async () => {
  const rules = RULES.filter((r) => ["blocked-threads", "scaling-blind", "call-timeout"].includes(r.id));
  const english = structuredClone(rules.map(({ id, name, about }) => ({ id, name, about })));
  state.l = "ar";
  state.c = (await catalogs.ar()).default as Catalog;
  expect(rules).toHaveLength(3);
  for (const rule of rules) {
    const shown = presentRule(rule);
    expect(shown.id).toBe(rule.id);
    expect(shown.name).not.toBe(rule.name);
    expect(shown.about).not.toBe(rule.about);
  }
  expect(rules.map(({ id, name, about }) => ({ id, name, about }))).toEqual(english);
});

it("managed capacity findings are deterministic across locales and translate cached results at render", async () => {
  const d = planningP3Fixture("generic.external-api");
  const english = runChecks(d);
  const finding = english.findings.find((f) => f.rule === "capacity")!;
  expect(finding.message).toContain("may be rejected.");
  const presentedEnglish = presentFinding(finding).message;
  // The pseudo-language has every message, translated or not yet.
  state.l = "en-XA";
  state.c = (await catalogs["en-XA"]()).default as Catalog;
  expect(runChecks(d)).toEqual(english);
  const shown = presentFinding(finding);
  expect(shown.message).not.toEqual(finding.message);
  expect(shown.message).not.toContain("may be rejected");
  state.l = "en";
  state.c = undefined;
  expect(presentFinding(finding).message).toEqual(presentedEnglish);
});

// The rules worded by src/checks/rulePresentation.ts: agents read the rule's own English, people the presented words,
// and in English they must be the same, letter for letter, but for the few sentences below.
const WORDED: readonly CheckRuleId[] = [
  "dead-letter",
  "no-reader",
  "sync-cycle",
  "sync-chain",
  "shared-database",
  "entry-gateway",
  "capacity",
  "hot-partition",
  "single-point",
  "secret-identity",
  "schema-registry",
  "dropped",
];

/** Where people read other words: ones a language can translate whatever the names are. An agent's text never moves. */
const FOR_PEOPLE: [RegExp, string][] = [
  [/^Messages (?!that )(.+?) kept failing ran out/, "Messages that kept failing at $1 ran out"],
  [/\b1 of its (\d+) replicas sit idle/, "1 of its $1 replicas sits idle"],
  [/; (.+?) writes? it and (.+?) reads? it\./, " (writers: $1; readers: $2)."],
  [/; (.+?) writes? it\./, " (writers: $1)."],
  [/; (.+?) reads? it\./, " (readers: $1)."],
  [/nothing checks that a new one is compatible/, "nothing verifies that a new version of it is compatible"],
  [/checks who's calling/, "verifies who's calling"],
];
const forPeople = (text: string) => FOR_PEOPLE.reduce((said, [from, to]) => said.replace(from, to), text);

const texts = (f: Finding) => ({
  title: f.title,
  message: f.message,
  rationale: f.rationale,
  label: f.fix?.label,
  choice: f.fix?.choice,
  options: f.fix?.options?.map((o) => [o.label, o.short]),
});

/** What a finding's card must say, from the rule's own English. */
const said = (f: Finding) =>
  texts({ ...f, message: forPeople(f.message), ...(f.rationale ? { rationale: forPeople(f.rationale) } : {}) });

const node = (id: string, stencil: string, more: Partial<DiagramNode> = {}): DiagramNode => ({
  id,
  stencil,
  label: id,
  x: 0,
  y: 0,
  ...more,
});
const edge = (from: string, to: string, more: object = {}) => ({ id: `${from}-${to}`, from, to, ...more });
const file = (nodes: DiagramNode[], edges: object[], more: object = {}) =>
  ({ format: "diagrams/v1", title: "Words", nodes, edges, ...more }) as DiagramFile;

/** One diagram per shape of sentence the rules can write. */
const SHAPES: Record<string, () => DiagramFile> = {
  "a queue nobody can fail": () =>
    file(
      [node("api", "generic.service"), node("jobs", "azure.storage-queue"), node("a", "generic.service")],
      [edge("api", "jobs"), edge("jobs", "a")],
    ),
  "a log three consumers can fail, one with a dead-letter route that misses types": () =>
    file(
      [
        node("api", "generic.service"),
        node("orders", "kafka.topic"),
        ...["a", "b", "c"].map((id) => node(id, "generic.service", { props: { failureRate: 0.25 } })),
        node("dlt", "kafka.topic"),
      ],
      [
        edge("api", "orders", { props: { emits: ["Placed", "Paid", "Sent"] } }),
        ...["a", "b", "c"].map((id) => edge("orders", id)),
        edge("orders", "dlt", { props: { dlq: true, filter: [] } }),
      ],
      { planning: { revision: "p4" } },
    ),
  "topics and queues with one reader too few": () =>
    file(
      [
        ...["one", "two", "three"].map((id) => node(id, "generic.service")),
        node("topic", "kafka.topic"),
        node("queue", "aws.sqs"),
        node("lonely", "aws.sqs"),
        node("orders-dlq", "aws.sqs"),
      ],
      [
        ...["one", "two", "three"].flatMap((id) => [edge(id, "topic"), edge(id, "queue")]),
        edge("one", "lonely"),
        edge("one", "orders-dlq"),
      ],
    ),
  "a chain, a loop and one replica in every way": () =>
    file(
      [
        node("web", "client.browser"),
        node("mobile", "client.mobile"),
        node("api", "generic.service", { props: { replicas: 1, latencyMs: 900, concurrency: 1 } }),
        ...["b", "c", "d", "e"].map((id) => node(id, "generic.service")),
      ],
      [
        edge("web", "api", { kind: "sync" }),
        edge("mobile", "api", { kind: "sync" }),
        edge("api", "b", { kind: "sync" }),
        edge("b", "c", { kind: "sync" }),
        edge("c", "d", { kind: "sync" }),
        edge("d", "e", { kind: "sync" }),
        edge("e", "d", { kind: "sync" }),
        edge("d", "d", { kind: "sync" }),
      ],
    ),
  "a consumer saved down behind two queues": () =>
    file(
      [
        node("web", "generic.service", { props: { ratePerSec: 5 } }),
        node("client", "client.browser", { props: { ratePerSec: 5 } }),
        node("q1", "aws.sqs"),
        node("q2", "aws.sqs"),
        node("worker", "generic.service", { props: { status: "down" } }),
      ],
      [edge("client", "web"), edge("web", "q1"), edge("web", "q2"), edge("q1", "worker"), edge("q2", "worker")],
    ),
  "topics in Avro and Protobuf": () =>
    file(
      [
        node("api", "generic.service"),
        node("orders avro", "kafka.topic"),
        node("bills protobuf", "kafka.topic"),
        node("more avro", "kafka.topic"),
        ...["a", "b", "c"].map((id) => node(id, "generic.service")),
      ],
      [
        ...["orders avro", "bills protobuf", "more avro"].map((id) => edge("api", id)),
        ...["a", "b", "c"].map((id) => edge("orders avro", id)),
      ],
    ),
};

it.each(Object.keys(SHAPES))("presents its findings in the rules' own English: %s", (name) => {
  const { findings } = runChecks(SHAPES[name](), { rules: WORDED });
  const worded = findings.filter((f) => f.words);
  expect(worded.length).toBeGreaterThan(0);
  for (const f of worded) expect(texts(presentFinding(f))).toEqual(said(f));
});

it("words lost messages, their counts and every rule as the English does", () => {
  const ctx = buildContext(SHAPES["topics and queues with one reader too few"]());
  const evidence = [{ simulation: "Rush", what: "dropped" as const, count: 12_345 }];
  for (const f of [
    droppedFinding(ctx, "queue", evidence),
    droppedFinding(ctx, "queue", evidence, ["one", "two", "three"]),
    droppedFinding(ctx, "orders-dlq", evidence, ["one"]),
    droppedFinding(ctx, "one", evidence),
  ])
    expect(texts(presentFinding(f))).toEqual(said(f));
  for (const what of ["dropped", "unread"] as const)
    for (const capped of [true, undefined])
      expect(presentEvidence({ simulation: "Rush", what, count: 12_345, capped })).toBe(
        evidenceText({ simulation: "Rush", what, count: 12_345, capped }),
      );
  for (const rule of RULES.filter((r) => WORDED.includes(r.id))) {
    const shown = presentRule(rule);
    expect([shown.name, shown.about]).toEqual([rule.name, rule.about]);
  }
});

it("leaves no English in a finding shown in another language", async () => {
  state.l = "en-XA";
  state.c = (await catalogs["en-XA"]()).default as Catalog;
  for (const shape of Object.values(SHAPES))
    for (const f of runChecks(shape(), { rules: WORDED }).findings.filter((x) => x.words)) {
      const shown = presentFinding(f);
      for (const text of [shown.title, shown.message, shown.rationale, ...(shown.fix ? [shown.fix.label] : [])])
        expect(text).toMatch(/^\[.*\]$/s);
    }
});
