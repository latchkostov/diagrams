import { describe, expect, it } from "vitest";
import type { DiagramFile } from "../../model/types";
import { entryNode, traceOnce } from "../../trace/headless";
import { toMermaid } from "../../trace/mermaid";
import { buildSequence } from "../../trace/sequence";
import { importText } from "../formats";
import { detectFormat } from "../importText";
import { LIMITS } from "../native";
import { parseMermaid } from "./read";

const read = (body: string) => parseMermaid(`sequenceDiagram\n${body}`);
const edges = (d: DiagramFile) => d.edges.map((e) => `${e.from} ${e.kind} ${e.to}${e.label ? `: ${e.label}` : ""}`);
const labels = (d: DiagramFile) => d.nodes.map((n) => n.label);

describe("participants", () => {
  it("reads declarations, aliases, types and participants that are only used", () => {
    const { diagram } = read(`
      participant A as Web app<br/>React
      actor Alice
      actor Admin phone as Mobile app
      participant DB@{ "type": "database", "alias": "Inner" } as Orders
      participant Q@{
        "type": "queue",
        "alias": "Jobs"
      }
      participant C@{ "type": "control" }
      create participant New One
      A->>New One: hi
      A->>Late #58; one: hi`);
    expect(diagram.nodes.map((n) => [n.id, n.label, n.sublabel, n.stencil])).toEqual([
      ["A", "Web app", "React", "azure.app-service"],
      ["Alice", "Alice", undefined, "client.user"],
      ["Admin-phone", "Mobile app", undefined, "client.mobile"],
      ["DB", "Orders", undefined, "generic.database"],
      ["Q", "Jobs", undefined, "generic.queue"],
      ["C", "C", undefined, "generic.service"],
      ["New-One", "New One", undefined, "generic.service"],
      ["Late-one", "Late : one", undefined, "generic.service"],
    ]);
  });

  it("keeps an alias given after the first use, and names a note's participants", () => {
    const { diagram } = read("A->>B: x\nparticipant B as Billing\nparticipant B\nNote over B,C: y");
    expect(labels(diagram)).toEqual(["A", "Billing", "C"]);
  });

  it("gives names that every object has, or that share an id, ids of their own", () => {
    const { diagram } = read("constructor->>__proto__: a\n__proto__->>toString: b\na b->>a-b: c\n日本->>🙂: d");
    expect(diagram.nodes.map((n) => n.id)).toEqual([
      "participant-constructor",
      "participant-__proto__",
      "participant-toString",
      "a-b",
      "a-b-2",
      "日本",
      "participant-1",
    ]);
    expect(labels(diagram).slice(0, 2)).toEqual(["constructor", "__proto__"]);
    expect(diagram.edges).toHaveLength(4);
  });
});

describe("arrows", () => {
  it.each([
    ["->", "A sync B"],
    ["->>", "A sync B"],
    ["-x", "A sync B"],
    ["-X", "A sync B"],
    ["-)", "A async B"],
    ["-->", "A async B"],
    ["-->>", "A async B"],
    ["--x", "A async B"],
    ["--)", "A async B"],
    ["<<->>", "A sync B"],
    ["<<-->>", "A sync B"],
    ["-|\\", "A sync B"],
    ["-|/", "A sync B"],
    ["-\\\\", "A sync B"],
    ["-//", "A sync B"],
    ["--|\\", "A async B"],
    ["--|/", "A async B"],
    ["--\\\\", "A async B"],
    ["--//", "A async B"],
    // The head is at the start: these point at A.
    ["/|-", "B sync A"],
    ["\\|-", "B sync A"],
    ["//-", "B sync A"],
    ["\\\\-", "B sync A"],
    ["/|--", "B async A"],
    ["\\|--", "B async A"],
    ["//--", "B async A"],
    ["\\\\--", "B async A"],
  ])("%s", (arrow, edge) => {
    for (const line of [`A${arrow}B: hi`, `A ${arrow} B : hi`, `A${arrow}+B: hi`, `A()${arrow}()B: hi`]) {
      const { diagram, warnings } = read(line);
      expect(edges(diagram), line).toEqual([`${edge}: hi`]);
      expect(labels(diagram), line).toEqual(["A", "B"]);
      const bars = line.includes("+") ? " and activation bars" : "";
      expect(warnings, line).toEqual([`Left out: the order of the steps${bars}.`]);
    }
  });

  it("keeps names with dashes, and words a name starts with", () => {
    const { diagram } = read(
      "front-xray->>order-api: a\nActor ->> System: b\nLink service->>Note-taker: c\nparty->>endpoint: d",
    );
    expect(edges(diagram)).toEqual([
      "front-xray sync order-api: a",
      "Actor sync System: b",
      "Link-service sync Note-taker: c",
      "party sync endpoint: d",
    ]);
  });

  it("shares a connection between repeated calls, and gives a reply none", () => {
    const { diagram, warnings } = read(`
      Web->>API:
      Web->>API: GET /a
      Web->>API: GET /b
      API-->>Web: 200
      API-)Web: pushed
      API--)Web: again
      Web-)API: event`);
    expect(edges(diagram)).toEqual(["Web sync API: GET /a", "API async Web: pushed", "Web async API: event"]);
    expect(warnings).toEqual(["Left out: the order of the steps and 4 replies or repeated calls."]);
  });

  it("takes a solid arrow that ends an activation as the reply, and any other as a call", () => {
    expect(edges(read("A->>+B: ask\nB->>-A: answer").diagram)).toEqual(["A sync B: ask"]);
    expect(edges(read("A->>B: ask\nB->>A: ask back").diagram)).toEqual(["A sync B: ask", "B sync A: ask back"]);
  });

  it("makes a dotted call a Request once it's answered, or called with a solid arrow", () => {
    expect(edges(read("A-->B: book\nB-->A: booked").diagram)).toEqual(["A sync B: book"]);
    expect(edges(read("A-->>B: one\nA->>B: two").diagram)).toEqual(["A sync B: one"]);
    expect(edges(read("A-)B: tell\nB--)A: told").diagram)).toEqual(["A async B: tell"]);
  });

  it("never makes a dependency of a message's name", () => {
    expect(read("A-)B: config\nA-)C: reads secrets: x").diagram.edges.map((e) => [e.label, e.relation])).toEqual([
      ["config", undefined],
      ["reads secrets: x", undefined],
    ]);
  });
});

describe("what people paste", () => {
  const checkout = `sequenceDiagram
    title: Checkout
    accDescr {
      How an order
      is placed
    }
    autonumber 10 5
    box rgb(33,66,99) Back end
      participant A
      participant B
    end
    link A: Wiki @ https://example.com/a
    links B: {"Wiki": "https://example.com/b"}
    %% A->>Commented: out
    loop every minute
      A->>+B: I #9829; you#59; <b>really</b>,<br/>List<Order> #lt;ok#gt;
      activate A
      Note right of B: thinking
      B->>B: think
      deactivate A
    end
    alt is sick
      B-->>A: no
    else is well
      B-->>A: yes
    end
    par one
      A->>C: x; A->>D: y # a comment; A->>E: z
    and two
      critical z
      option w
      end
    end
    opt more
      break stop
      end
    end
    rect rgba(0, 0, 255, .1)
      destroy C
      A-xC: wrap: bye
    end`;
  const expected = ["A sync B: I ♥ you; really, List<Order> <ok>", "A sync C: x", "A sync D: y"];

  it("leaves out what a diagram can't hold, and says it in one line", () => {
    const { diagram, warnings } = parseMermaid(checkout);
    expect(diagram.title).toBe("Checkout");
    expect(diagram.description).toBe("How an order is placed");
    expect(labels(diagram)).toEqual(["A", "B", "C", "D"]);
    expect(edges(diagram)).toEqual(expected);
    expect(warnings).toEqual([
      "Left out: the order of the steps, 3 replies or repeated calls, 1 step inside one component, 1 loop, 4 conditions, " +
        "1 parallel part, 1 note, 1 box, 1 highlight, activation bars, step numbers, when participants start and end, and links.",
    ]);
  });

  it.each([
    ["CRLF", checkout.replaceAll("\n", "\r\n")],
    ["a byte order mark and blank lines", `\uFEFF\n\n${checkout}`],
    ["front matter and directives", `---\nconfig:\n  theme: dark\n---\n%%{init: {\n'a': 1\n}}%%\n%% note\n${checkout}`],
    ["a directive on the same line", `%%{init: {"theme":"dark"}}%% ${checkout}`],
    ["a fence", "```mermaid\n" + checkout + "\n```"],
    ["a fence without a language", "~~~\n" + checkout + "\n~~~\n"],
    ["an Azure DevOps fence", "::: mermaid\n" + checkout + "\n:::"],
    [
      "a README",
      `<h1 align="center">Shop</h1>\n\n\`\`\`yaml\nservices:\n  a: 1\n\`\`\`\n\n- List\n\n  \`\`\`mermaid\n${checkout.replace(/^/gm, "  ")}\n  \`\`\`\n\nMore.`,
    ],
  ])("reads it with %s", async (_, text) => {
    expect(detectFormat(text)).toBe("mermaid");
    const outcome = await importText(text, "README.md");
    expect(outcome).toMatchObject({ ok: true, format: "mermaid", diagram: { title: "Checkout" } });
    if (outcome.ok === true) {
      expect(edges(outcome.diagram)).toEqual(expected);
      expect(outcome.warnings).toHaveLength(1);
    }
  });

  it("opens the first diagram it can read in a page with several", async () => {
    const text =
      "# A\n```mermaid\nerDiagram\n  A ||--o{ B : has\n```\n```js\nsequenceDiagram\n```\n```mermaid\nsequenceDiagram\n  A->>B: hi\n```";
    const outcome = await importText(text, "notes.md");
    expect(outcome).toMatchObject({
      ok: true,
      diagram: { title: "notes" },
      warnings: [
        "The text has 2 Mermaid diagrams. This is the first one that can be read. Left out: the order of the steps.",
      ],
    });
  });

  it("leaves other text alone", () => {
    for (const text of ["hello", "# Notes\n```js\nconst a = 1;\n```", "```\nplain\n```", "the sequenceDiagram keyword"])
      expect(detectFormat(text), text).toBeUndefined();
    expect(detectFormat("services:\n  a:\n    image: x\n")).toBe("compose");
    expect(detectFormat("asyncapi: 3.0.0\ninfo:\n  description: |\n    ```mermaid\n    graph LR\n    ```\n")).toBe(
      "asyncapi",
    );
  });
});

describe("what can't be read", () => {
  it("counts and names the lines, and keeps the rest", () => {
    const { diagram, warnings } = read("A->>B: hi\nB=>C: no\n\nend\nA>>B\nelse\nA->>: x\nloop forever");
    expect(edges(diagram)).toEqual(["A sync B: hi"]);
    expect(warnings).toEqual([
      "6 lines couldn't be read: line 3 “B=>C: no”, line 5 “end”, line 6 “A>>B”, and 3 more. " +
        "Left out: the order of the steps and 1 loop.",
    ]);
    expect(read("A->>B: hi\nA--->B: x\nA->>B->>C: y\nparticipant A:B").warnings[0]).toMatch(/^3 lines/);
  });

  it("refuses a file with nothing to draw, and says how to fix it", async () => {
    expect(() => read("")).toThrow("This sequence diagram has no participants.");
    expect(() => read("%% nothing")).toThrow(/no participants/);
    expect(() => read("hello\nworld")).toThrow(/See line 2 “hello”\. A step looks like/);
    expect(await importText("sequenceDiagram\nhello", "a.mmd")).toMatchObject({ ok: false });
    expect(await importText("```mermaid\nclassDiagram\n```")).toMatchObject({
      ok: false,
      error: expect.stringContaining("classDiagram"),
    });
  });
});

describe("hostile text", () => {
  it("has no HTML in its labels, and no characters that don't exist", () => {
    const { diagram } = read(
      `participant A as <img src=x onerror=alert(1)>Web<script>alert(1)</script>\nA->>B: <a href="javascript:x">go</a> #0; #99999999; #55357; #constructor; &lt;b&gt;`,
    );
    expect(diagram.nodes[0].label).toBe("Webalert(1)");
    expect(diagram.edges[0].label).toBe("go #0; #99999999; #55357; #constructor; <b>");
  });

  it("cuts endless names", () => {
    const { diagram } = read(`${"a".repeat(100_000)}->>B: ${"word ".repeat(50_000)}`);
    expect(diagram.nodes[0].id).toHaveLength(64);
    expect(diagram.nodes[0].label).toHaveLength(500);
    expect(diagram.edges[0].label).toBe(`${"word ".repeat(11)}word…`);
    expect(read(`A->>B: ${"🙂".repeat(80)}`).diagram.edges[0].label).toBe(`${"🙂".repeat(29)}…`);
  });

  it("stops at the importers' limits", () => {
    const many = Array.from({ length: LIMITS.maxNodes + 1 }, (_, i) => `participant p${i}`).join("\n");
    expect(() => read(many)).toThrow("This sequence diagram has more than 5,000 participants.");
    const calls: string[] = [];
    for (let a = 0; calls.length <= LIMITS.maxEdges; a++) for (let b = 0; b < 200; b++) calls.push(`a${a}->>b${b}: x`);
    expect(() => read(calls.join("\n"))).toThrow("more than 20,000 connections");
    expect(() => parseMermaid("sequenceDiagram\n" + "x".repeat(LIMITS.maxTextChars))).toThrow(/too large|limit/i);
  });

  // Each would take minutes or more with a scan that starts over at every character.
  const n = 300_000;
  it.each([
    ["open tags", `A->>B: ${"<a".repeat(n)}`],
    ["one long tag", `A->>B: <${"a".repeat(n)}`],
    ["line breaks that never close", `A->>B: ${"<br ".repeat(n)}${" ".repeat(n)}`],
    ["entities that never end", `A->>B: ${"#a".repeat(n)}${"&#".repeat(n)}`],
    ["dashes", `A${"-".repeat(n)}B: x`],
    ["slashes", `A${"/|".repeat(n)}B: x`],
    ["spaces", `A${" ".repeat(n)}B${" ".repeat(n)}`],
    ["empty statements", ";\n ".repeat(n)],
    ["data that never closes", "participant A@{ \n".repeat(n / 10)],
    ["long data", `participant A@{ ${"type ".repeat(n)}}`],
    ["directives that never close", "%%{\n".repeat(n)],
    ["descriptions that never close", "accDescr {\n".repeat(n / 10)],
    ["keywords", `note over ${",".repeat(n)}`],
    ["open blocks", "loop\n".repeat(n)],
  ])("reads %s in linear time", (_, body) => {
    const start = performance.now();
    expect(read(`X->>Y: ok\n${body}`).diagram.edges[0].label).toBe("ok");
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  it.each([
    ["front matter", `---\n${"\n ".repeat(n)}`],
    ["front matter that almost closes", `---\n${"---   x\n".repeat(n)}`],
    ["fences", "```\n".repeat(n)],
    ["fences that never close", `\`\`\`\`mermaid\n${"```\n".repeat(n)}`],
    ["blank lines", "\n \t".repeat(n)],
    ["directives", `${"%%{".repeat(n)}\n${"%%{\n".repeat(n)}`],
  ])("recognises %s in linear time", (_, text) => {
    const start = performance.now();
    detectFormat(text);
    expect(() => parseMermaid(text)).toThrow();
    expect(performance.now() - start).toBeLessThan(5_000);
  });
});

describe("round trip: a traced message, copied as Mermaid and opened again", () => {
  const examples = import.meta.glob<DiagramFile>("../../examples/*.json", { eager: true, import: "default" });
  it.each(Object.entries(examples).map(([path, d]) => [path.split("/").pop()!, d] as const))("%s", (_, example) => {
    expect(entryNode(example)).toBeDefined();
    const model = buildSequence(traceOnce(example)!, example);
    const { diagram, warnings } = parseMermaid(toMermaid(model));
    const squeeze = (s: string) => s.replace(/\s+/g, " ").trim();
    expect(diagram.title).toBe(`${model.title} · ${model.summary}`);
    expect(labels(diagram)).toEqual(model.participants.map((p) => squeeze(p.label)));
    // The connections the message used, each once: neither replies nor retries add one.
    const order = new Map(model.participants.map((p, i) => [p.id, i]));
    const used = new Set(
      model.items.flatMap((i) =>
        i.kind === "arrow" && i.style !== "reply" && i.style !== "retry" && i.from !== i.to
          ? [`${order.get(i.from)} ${i.style === "sync" ? "sync" : "async"} ${order.get(i.to)}`]
          : [],
      ),
    );
    const at = new Map(diagram.nodes.map((n, i) => [n.id, i]));
    expect(new Set(diagram.edges.map((e) => `${at.get(e.from)} ${e.kind} ${at.get(e.to)}`))).toEqual(used);
    expect(diagram.edges).toHaveLength(used.size);
    expect(warnings).toEqual([expect.stringMatching(/^Left out: /)]);
  });
});
