import { describe, expect, it } from "vitest";
import type { DiagramFile } from "../../model/types";
import { entryNode, traceOnce } from "../../trace/headless";
import { toMermaid } from "../../trace/mermaid";
import { buildSequence } from "../../trace/sequence";
import { importFiles, importText } from "../formats";
import { detectFormat } from "../importText";
import { LIMITS, tooLargeMessage } from "../native";
import { looksLikeMermaid, mermaidBlocks } from "../sniff";
import lineCases from "./fixtures/sequence-lines.json";
import { parseMermaid } from "./read";

const read = (body: string) => parseMermaid(`sequenceDiagram\n${body}`);
const edges = (d: DiagramFile) => d.edges.map((e) => `${e.from} ${e.kind} ${e.to}${e.label ? `: ${e.label}` : ""}`);
const labels = (d: DiagramFile) => d.nodes.map((n) => n.label);

// Every case was read by Mermaid's own parsers too (11.17.2 and 13.0.0, January 2027). `mermaid` says whether they
// take the text. When they do, the participants, connections and title are theirs, or `unread` names the line.
describe("lines that are easy to read wrong", () => {
  it.each(lineCases.map((c) => [c.name, c] as const))("%s", (_, c) => {
    const { diagram, warnings } = parseMermaid(`sequenceDiagram\n${c.text}`, "-");
    const name = new Map(diagram.nodes.map((n) => [n.id, [n.label, n.sublabel].filter(Boolean).join(" ")]));
    expect([...name.values()]).toEqual(c.participants);
    expect(
      diagram.edges.map((e) => `${name.get(e.from)} ${e.kind} ${name.get(e.to)}${e.label ? `: ${e.label}` : ""}`),
    ).toEqual(c.connections);
    expect(diagram.title).toBe(c.title ?? "-");
    if (c.unread) expect(warnings[0]).toContain(c.unread);
    else expect(warnings.join()).not.toContain("couldn't be read");
  });
});

describe("a keyword, more words and an arrow", () => {
  const words =
    "participant actor create destroy activate deactivate autonumber note end title links link properties details " +
    "accTitle accDescr box loop alt else opt par_over par and critical option break rect";
  it.each(words.split(" "))("%s: the step is drawn or named", (word) => {
    for (const arrow of ["->>", "-x", "--)"])
      for (const [before, after] of [
        ["", ""],
        ["", "\nend"],
        ["alt a\n", "\nend"],
        ["par a\n", "\nend"],
        ["critical a\n", "\nend"],
      ]) {
        const line = `${word} Service ${arrow} DB: save`;
        const { diagram, warnings } = read(`A->>B: x\n${before}${line}${after}`);
        const drawn = diagram.edges.some((e) => e.label === "save");
        expect(drawn || warnings[0].includes(`“${line}”`), before + line + after).toBe(true);
        expect([diagram.title, diagram.description].join()).not.toContain("save");
      }
  });
});

describe("participants", () => {
  it("reads declarations, aliases, types and participants that are only used", () => {
    const { diagram } = read(`
      participant A as Web app<br/>React
      actor Alice
      actor Admin as Mobile app
      participant DB@{ "type": "database", "alias": "Inner" } as Orders
      participant Q@{
        "type": "queue",
        "alias": "Jobs"
      }
      participant C@{ "type": "control" }
      participant P@{ "type": "actor" }
      create participant New One
      A->>New One: hi
      A->>Late #58; one: hi`);
    expect(diagram.nodes.map((n) => [n.id, n.label, n.sublabel, n.stencil])).toEqual([
      ["A", "Web app", "React", "azure.app-service"],
      ["Alice", "Alice", undefined, "client.user"],
      ["Admin", "Mobile app", undefined, "client.mobile"],
      ["DB", "Orders", undefined, "generic.database"],
      ["Q", "Jobs", undefined, "generic.queue"],
      ["C", "C", undefined, "generic.service"],
      ["P", "P", undefined, "client.user"],
      ["New-One", "New One", undefined, "generic.service"],
      ["Late-one", "Late : one", undefined, "generic.service"],
    ]);
  });

  it("keeps an alias given after the first use, and names a note's participants", () => {
    const { diagram } = read("A->>B: x\nparticipant B as Billing\nparticipant B\nNote over B,C: y");
    expect(labels(diagram)).toEqual(["A", "Billing", "C"]);
  });

  it("takes a type that comes after the first use, and keeps it", () => {
    const stencils = (body: string) => read(`S->>Bob: x\n${body}`).diagram.nodes.map((n) => [n.label, n.stencil]);
    const types = 'participant S@{ "type": "database" }\nactor Bob';
    const expected = [
      ["S", "generic.database"],
      ["Bob", "client.user"],
    ];
    expect(stencils(types)).toEqual(expected);
    expect(stencils(`${types}\nparticipant S\nparticipant Bob\nactor S`)).toEqual(expected);
    expect(stencils(`${types}\nparticipant S as T`)[0]).toEqual(["T", "generic.database"]);
    expect(stencils(`${types}\nparticipant S@{ "type": "queue" }`)[0]).toEqual(["S", "generic.queue"]);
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
        "1 parallel part, 1 note, 1 box, 1 highlight, activation bars, step numbers, when participants start and end, links, " +
        "and the text after “#” in line 28 “# a comment; A->>E: z”.",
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
    ["a byte order mark before a fence", "\uFEFF```mermaid\n" + checkout + "\n```"],
  ])("reads it with %s", async (_, text) => {
    // YAML in a page is only seen not to be a compose file once it's read.
    expect(detectFormat(text)).toBe(text.includes("services:") ? "compose" : "mermaid");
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

  it("opens what isn't Mermaid as before, also with a Mermaid diagram in its text", async () => {
    const block = "```mermaid\nsequenceDiagram\nA->>B: hi\n```";
    const drawio = `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="2" value="Web\n${block.replaceAll(">", "&gt;")}\n" vertex="1" parent="1" style="shape=cloud;"><mxGeometry x="0" y="0" width="80" height="40"/></mxCell>
</root></mxGraphModel>`;
    expect(detectFormat(drawio)).toBe("drawio");
    expect(await importText(drawio, "a.drawio")).toMatchObject({ ok: true, format: "drawio" });
    const compose = `services:\n  web:\n    image: nginx\nx-notes: |\n${block.replace(/^/gm, "  ")}\n`;
    expect(await importText(compose, "compose.yaml")).toMatchObject({ ok: true, format: "compose" });
    // In quotes it needs only one space.
    const quoted = `services:\n  web:\n    image: nginx\nx-notes: "\n${block.replace(/^/gm, " ")}\n "\n`;
    expect(await importText(quoted, "compose.yaml")).toMatchObject({ ok: true, format: "compose" });
  });

  const README = "# Shop\n\n```yaml\nservices:\n  a: 1\n```\n\n```mermaid\nsequenceDiagram\nA->>B: hi\n```\n";

  it("opens a page with a compose file in it beside other files too", async () => {
    const notes = { name: "notes.txt", text: "hello" };
    for (const files of [
      [{ name: "README.md", text: README }, notes],
      [notes, { name: "page", text: README }],
    ])
      expect(await importFiles(files)).toMatchObject({ ok: true, format: "mermaid" });
    const compose = { name: "compose.yaml", text: "services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n" };
    const override = { name: "compose.override.yaml", text: "services:\n  web:\n    image: caddy\n" };
    expect(await importFiles([compose, override, { name: "README.md", text: README }])).toMatchObject({
      ok: true,
      format: "compose",
    });
  });

  it("says what's wrong with a broken compose file, whatever its text holds", async () => {
    const broken = "services:\n  web: [nginx\nx-notes: |\n  ```mermaid\n  sequenceDiagram\n  A->>B: hi\n  ```\n";
    const outcome = await importText(broken, "docker-compose.yml");
    expect(outcome).toEqual(await importText(broken.replace("mermaid", "text"), "docker-compose.yml"));
    expect(outcome.ok).toBe(false);
  });

  it("finds the diagram after a sentence that starts with Graph, and inside a note", () => {
    const page = (before: string, after = "") =>
      `${before}\n\`\`\`mermaid\nsequenceDiagram\nA->>B: hi\n\`\`\`\n${after}`;
    for (const text of [
      page("Graph databases are fast.\n"),
      page("Flowchart of the order:\n"),
      page("sequenceDiagram is the word to use.\n"),
      page("::: note", ":::\n"),
      page("```mermaid``` starts a diagram."),
      page(":::\nfree\n:::"),
    ]) {
      expect(detectFormat(text), text).toBe("mermaid");
      expect(edges(parseMermaid(text).diagram), text).toEqual(["A sync B: hi"]);
      expect(mermaidBlocks(text), text).toHaveLength(1);
    }
    for (const first of [
      "graph",
      "flowchart LR",
      "graph TD;",
      "flowchart TB %% x",
      "sequenceDiagram",
      "sequenceDiagram;",
    ])
      expect(looksLikeMermaid(`${first}\n`), first).toBe(true);
    // No diagram further down: what to change is worth saying.
    expect(detectFormat("graph of orders")).toBe("mermaid");
    expect(looksLikeMermaid("graph of orders")).toBe(false);
  });

  it.each(["sequenceDiagram\nA->>B: hi", "flowchart LR\nA --> B"])("keeps a private diagram private: %s", (body) => {
    const meta = '%% diagrams:{"v":1,"nodes":{},"private":true}';
    expect(parseMermaid(`${meta}\n${body}`).diagram.private).toBe(true);
    expect(parseMermaid(`---\ntitle: T\n---\n${meta}\n%% more\n${body}`).diagram.private).toBe(true);
    expect(parseMermaid(`${body}\n${meta}`).diagram.private).toBe(true);
    expect(parseMermaid(body).diagram.private).toBeUndefined();
  });

  it("prefers the diagram's own title to the front matter's, as Mermaid does", () => {
    expect(parseMermaid("---\ntitle: Front\n---\nsequenceDiagram\ntitle: Own\nA->>B: x").diagram.title).toBe("Own");
  });

  it("names the text that a # cut off, and counts the rest", () => {
    expect(read("A->>B: Fix #1\nparticipant A as Web #2\nB->>C: ok #\nloop a # b\nend").warnings).toEqual([
      "Left out: the order of the steps, 1 loop, and the text after “#” in 2 lines, such as line 2 “#1”.",
    ]);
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

  it("drops characters that hide text or turn it around", () => {
    const { diagram, warnings } = parseMermaid(
      '---\ntitle: "Pay\u202eroll\u0007"\n---\nsequenceDiagram\nparticipant A as a\u202eb#8238;c&#8203;d#127;\n' +
        "A->>\u200b: x\u2066y\nx\u202ey",
    );
    expect(diagram.title).toBe("Payroll");
    expect(labels(diagram)).toEqual(["abcd", "participant-1"]);
    expect(diagram.edges[0].label).toBe("xy");
    expect(warnings[0]).toContain("line 7 “xy”");
    const long = `---\ntitle: ${"a".repeat(9_000)}\n---\n`;
    expect(parseMermaid(`${long}sequenceDiagram\nA->>B: x`).diagram.title).toHaveLength(500);
    // A flowchart is how we export, so it keeps its whole title.
    expect(parseMermaid(`${long}flowchart LR\nA`).diagram.title).toHaveLength(9_000);
  });

  it("doesn't read participant data that is too long", () => {
    const data = (n: number) => read(`A->>B: x\nparticipant C@{ "x": "${"y".repeat(n)}", "type": "database" }`);
    expect(data(1_900).diagram.nodes[2].stencil).toBe("generic.database");
    const long = data(2_000);
    expect(labels(long.diagram)).toEqual(["A", "B"]);
    expect(long.warnings[0]).toMatch(/^1 line couldn't be read: line 3/);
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
    expect(() => parseMermaid("sequenceDiagram\n" + "x".repeat(LIMITS.maxTextChars))).toThrow(
      tooLargeMessage("sequenceDiagram\n".length + LIMITS.maxTextChars),
    );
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
    ["crosses", `A${"-x".repeat(n)}B: x`],
    ["# signs", `A${" #".repeat(n)}`],
    ["keywords", `note over ${",".repeat(n)}`],
    ["open blocks", "loop\n".repeat(n)],
  ])("reads %s in linear time", (_, body) => {
    const start = performance.now();
    expect(read(`X->>Y: ok\n${body}`).diagram.edges[0].label).toBe("ok");
    expect(performance.now() - start).toBeLessThan(5_000);
  });

  // Counted, not timed: how far each forward search goes, for 1 MB. A search that starts over for every line goes
  // thousands of times as far as the text is long.
  it.each([
    ["data that never closes", "actor a@{\n", ""],
    ["data that closes at the end of the file", "actor a@{\n", "}"],
    ["data whose end is in quotes", 'actor a@{"}\n', ""],
    ["steps on one line", "A->>B: x;", ""],
    ["empty statements on one line", "; ", ""],
    ["comments", "#\n% x\n", ""],
    ["descriptions that never close", "accDescr {\n", ""],
    ["directives that never close", "%%{\n", ""],
  ])("looks at %s a few times at most", (_, line, end) => {
    const text = `sequenceDiagram\nX->>Y: ok\n${line.repeat(1_000_000 / line.length)}${end}`;
    const { indexOf, charAt } = String.prototype;
    let steps = 0;
    String.prototype.indexOf = function (search, from = 0) {
      const found = indexOf.call(this, search, from);
      steps += (found < 0 ? this.length : found) - from;
      return found;
    };
    String.prototype.charAt = function (i) {
      steps++;
      return charAt.call(this, i);
    };
    try {
      parseMermaid(text);
    } finally {
      Object.assign(String.prototype, { indexOf, charAt });
    }
    expect(steps).toBeGreaterThan(0);
    expect(steps).toBeLessThan(10 * text.length);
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
