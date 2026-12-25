import { describe, expect, it } from "vitest";
import type { DiagramFile } from "../model/types";
import type { Block, Inline, ReportDocument } from "./document";
import { cleanSentence, cleanText, theirs, withCleanLabels } from "./clean";
import { textBlocks } from "./diagramText";
import { escapeHtml, placeOnPaper, toHtml } from "./html";
import { escapeMarkdown, toMarkdown } from "./markdown";

const doc = (blocks: Block[], over: Partial<ReportDocument> = {}): ReportDocument => ({
  locale: "en",
  rtl: false,
  title: "Shop",
  intro: [],
  sections: [{ id: "components", title: "Components", blocks }],
  noPicture: "No picture",
  noMermaid: "Too large",
  ...over,
});
const md = (blocks: Block[]) => toMarkdown(doc(blocks)).split("## Components\n\n")[1].trimEnd();
const html = (blocks: Block[]) => /<\/h2>\n([\s\S]*?)\n<\/section>/.exec(toHtml(doc(blocks)))![1];
const p = (...text: Inline[]): Block => ({ kind: "p", text });
const table = (...cell: Inline[]): Block => ({
  kind: "table",
  label: "Things",
  columns: [{ title: "Name" }, { title: "Used", number: true }],
  rows: [[cell, ["1"]]],
});

describe("a name from the diagram stays a name", () => {
  // Made-up names with everything that means something to Markdown, HTML, GitHub or a table.
  const names: [name: string, markdown: string, html: string][] = [
    ["orders|billing", "orders\\|billing", "orders|billing"],
    ["`rm -rf`", "\\`rm -rf\\`", "`rm -rf`"],
    ["<script>alert(1)</script>", "\\<script\\>alert(1)\\</script\\>", "&lt;script&gt;alert(1)&lt;/script&gt;"],
    ["<img src=x onerror=alert(1)>", "\\<img src=x onerror=alert(1)\\>", "&lt;img src=x onerror=alert(1)&gt;"],
    ["[pay](javascript:alert(1))", "\\[pay\\](javascript:alert(1))", "[pay](javascript:alert(1))"],
    ["![x](https://a.example/b.png)", "!\\[x\\](https://a.example/b.png)", "![x](https://a.example/b.png)"],
    ["**bold** _it_ ~~no~~", "\\*\\*bold\\*\\* \\_it\\_ \\~\\~no\\~\\~", "**bold** _it_ ~~no~~"],
    ["order_created_v2", "order_created_v2", "order_created_v2"],
    ["R&D &lt; &#60;", "R&D \\&lt; \\&#\u200b60;", "R&amp;D &amp;lt; &amp;#60;"],
    ["$x^2$", "\\$x^2\\$", "$x^2$"],
    ["C:\\temp\\", "C:\\\\temp\\\\", "C:\\temp\\"],
    ["ask @payments about #12", "ask @\u200bpayments about #\u200b12", "ask @payments about #12"],
    ['say "hi"', 'say "hi"', "say &quot;hi&quot;"],
  ];
  it.each(names)("%s", (name, markdown, page) => {
    expect(escapeMarkdown(name)).toBe(markdown);
    expect(escapeHtml(name)).toBe(page);
    expect(md([table({ name })])).toContain(`| ${markdown} | 1 |`);
    expect(html([table({ name })])).toContain(`<bdi>${page}</bdi>`);
  });

  it("keeps a line break inside its cell, its heading and its line", () => {
    const name = "Orders\r\n## Not a heading\n| nor | a row |";
    expect(md([table({ name })]).split("\n")).toHaveLength(3);
    expect(md([{ kind: "heading", text: [{ name }] }])).toBe("### Orders ## Not a heading \\| nor \\| a row \\|");
    expect(toMarkdown(doc([], { title: name })).split("\n")[0]).toBe("# Orders ## Not a heading \\| nor \\| a row \\|");
  });

  it("doesn't start a list, a heading, a quote or a rule", () => {
    for (const [name, line] of [
      ["- item", "\\- item"],
      ["+ item", "\\+ item"],
      ["# title", "\\# title"],
      ["> quote", "\\> quote"],
      ["=====", "\\====="],
      ["---", "\\---"],
      ["1. first", "1\\. first"],
      ["2) second", "2\\) second"],
      ["    code", "code"],
    ])
      expect(md([p({ name })])).toBe(line);
  });

  it("keeps right-to-left words in their place", () => {
    const arabic = "خدمة الطلبات";
    expect(md([p({ name: arabic }, " (3)")])).toBe(`\u2068${arabic}\u2069 (3)`);
    expect(html([p({ name: arabic }, " (3)")])).toBe(`<p><bdi>${arabic}</bdi> (3)</p>`);
    // The marks around left-to-right names are only litter in a text file.
    expect(md([p("Callers: \u2068Orders\u2069")])).toBe("Callers: Orders");
  });
});

describe("text on its way into the report", () => {
  it("loses control characters and the marks that reorder what follows, and nothing else", () => {
    // "Trojan source": an override would show gpj.exe as exe.jpg.
    expect(cleanText("report\u202egpj.exe")).toBe("reportgpj.exe");
    expect(cleanText("API \u2067خدمة\u2069 \u2066open")).toBe("API خدمة open");
    expect(cleanText("a\u0000b\u001b[31m\ufeff\u0007\u0085")).toBe("ab[31m");
    expect(cleanText("one\r\ntwo\rthree\n\tfour \u200f🙂")).toBe("one\ntwo\nthree\n\tfour \u200f🙂");
  });

  it("breaks a line where a separator does", () => {
    expect(cleanText("one\u2028two\u2029three")).toBe("one\ntwo\nthree");
    expect(md([p("one\u2028two"), { kind: "heading", text: ["a\u2029b"] }, table({ code: "x\u2028y" })])).not.toMatch(
      /[\u2028\u2029]/,
    );
  });

  it("keeps the app's isolates in a finished sentence, and none that reach beyond it", () => {
    expect(cleanSentence("\u2068API\u2069 is down")).toBe("\u2068API\u2069 is down");
    // Someone's own, in a name the app has isolated: closed too early, never closed, or the wrong way round.
    expect(cleanSentence("\u2068A\u2069PI\u2069 is down")).toBe("\u2068A\u2069PI is down");
    expect(cleanSentence("\u2068A\u2068PI\u2069 is down")).toBe("A\u2068PI\u2069 is down");
    expect(cleanSentence("A\u2068PI is \u2067down\u202e")).toBe("API is down");
    expect(cleanSentence("\u2069A\u2068")).toBe("A");
    // Marks somebody typed can't end the app's isolate early and start another.
    expect(cleanSentence(`In ${theirs("Sale \u2069X\u2068 end")}.`)).toBe("In \u2068Sale X end\u2069.");
  });

  it("names a component by its id in Mermaid, clean, when its label is only marks", () => {
    const d = withCleanLabels({
      format: "diagrams/v1",
      title: "T",
      nodes: [{ id: "api\u2028two", label: "\u202e", stencil: "generic.service", x: 0, y: 0 }],
      groups: [{ id: "g\u2068x\u2069", label: "", x: 0, y: 0, width: 10, height: 10 }],
      edges: [],
    } as unknown as DiagramFile);
    expect(d.nodes[0]).toMatchObject({ id: "api\u2028two", label: "api\ntwo" });
    expect(d.groups![0]).toMatchObject({ id: "g\u2068x\u2069", label: "gx" });
  });
});

describe("a description's Markdown", () => {
  const written = (text: string) => textBlocks(text, 1000);

  it("keeps its paragraphs, lists, bold and code, and flattens its headings", () => {
    const text = "# Why\n\nThe **ledger** owns `orders|v1`.\n\n- one\n- two";
    expect(md(written(text))).toBe("**Why**\n\nThe **ledger** owns `orders|v1`.\n\n- one\n- two");
    expect(html(written(text))).toBe(
      "<p><strong>Why</strong></p>\n<p>The <strong>ledger</strong> owns <code>orders|v1</code>.</p>\n<ul><li>one</li><li>two</li></ul>",
    );
  });

  it("links only to web pages and mail", () => {
    expect(md(written("[the runbook](https://wiki.example/a_(b)?x=1|2)"))).toMatch(
      /^\[the runbook\]\(https:\/\/wiki\.example\/a%5Fb?/,
    );
    for (const href of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,x",
      "vbscript:x",
      "/local",
      "file:///c",
    ]) {
      const block: Block = p({ link: href, text: ["click"] });
      expect(md([block]), href).toBe("click");
      expect(html([block]), href).toBe("<p>click</p>");
    }
    expect(html([p({ link: 'https://a.example/"onmouseover="x', text: ["a"] })])).not.toContain('"onmouseover');
  });

  it("never loads its pictures", () => {
    const blocks = written("before ![a cat](https://tracker.example/x.png) after");
    expect(html(blocks)).not.toContain("tracker");
    expect(md(blocks)).not.toContain("tracker");
    expect(md(blocks)).toContain("a cat");
  });

  it("keeps HTML as text and a code block's fence longer than those inside", () => {
    expect(html(written('<iframe src="https://a.example"></iframe>'))).not.toContain("<iframe");
    expect(md([{ kind: "code", code: "```js\nx\n```" }])).toBe("````\n```js\nx\n```\n````");
    expect(md([table({ code: "a|b`c" })])).toContain("| ``a\\|b`c`` | 1 |");
  });

  it("keeps every list under an item, numbered as it was", () => {
    const text = "- Parent\n    - Deep\n  - Shallow\n- Steps\n  3. three\n  4. four";
    expect(md(written(text))).toBe("- Parent\n  - Deep\n  - Shallow\n- Steps\n  3. three\n  4. four");
    expect(html(written(text))).toBe(
      '<ul><li>Parent<ul><li>Deep</li></ul><ul><li>Shallow</li></ul></li><li>Steps<ol start="3"><li>three</li><li>four</li></ol></li></ul>',
    );
  });

  it("starts a list at nought too", () => {
    expect(html(written("0. nought\n1. one"))).toBe('<ol start="0"><li>nought</li><li>one</li></ol>');
    expect(md(written("0. nought\n1. one"))).toBe("0. nought\n1. one");
  });

  it("shows a table as the app does: its headings' words, and one without rows too", () => {
    expect(html(written("| **Owner** | Cost |\n| --- | ---: |"))).toBe(
      '<div class="table"><table><thead><tr><th scope="col"><strong>Owner</strong></th><th scope="col" class="number">Cost</th></tr></thead></table></div>',
    );
    expect(md(written("| **Owner** | Cost |\n| --- | ---: |\n| Ana | 3 |"))).toBe(
      "| **Owner** | Cost |\n| --- | ---: |\n| Ana | 3 |",
    );
  });

  it("keeps what's struck out, quoted, or on a line of its own", () => {
    expect(md(written("~~MySQL~~ Postgres\nsince May"))).toBe("~~MySQL~~ Postgres\\\nsince May");
    expect(html(written("~~MySQL~~ Postgres\nsince May"))).toBe("<p><s>MySQL</s> Postgres<br>since May</p>");
    expect(md(written("> Ask first"))).toBe("> Ask first");
  });

  it("keeps a pipe in code inside its cell, whatever comes before it", () => {
    // Where a table ends a cell: at a pipe with an even number of backslashes before it.
    const cells = (row: string) => row.split(/(?<!\\)(?:\\\\)*\|/).length - 2;
    for (const code of ["a|b", "a\\|b", "a\\\\|b", "`a\\|`|"]) {
      const row = md([table({ code })]).split("\n")[2];
      expect(cells(row), row).toBe(2);
    }
    expect(md([table({ code: "a\\|b" })])).toContain("| <code>a\\\\\\|b</code> | 1 |");
    expect(md([p({ code: "a\\|b" })])).toBe("`a\\|b`");
  });

  it("leaves the other backslashes in code as they are, in a cell too", () => {
    expect(md([table({ code: "C:\\logs\\a|b" })])).toContain("| `C:\\logs\\a\\|b` |");
    expect(md([p({ code: "C:\\logs|x\\" })])).toBe("`C:\\logs|x\\`");
  });

  it("says when it's cut", () => {
    const blocks = textBlocks("word ".repeat(100), 50);
    expect(md(blocks)).toMatch(/word\n\n\(Shortened\)$/);
    // Not between the two halves of one character.
    expect(JSON.stringify(textBlocks("ab🙂", 3))).not.toContain("\\ud83d");
  });

  it("quotes every line of a note", () => {
    expect(md([{ kind: "quote", blocks: written("one\n\ntwo") }])).toBe("> one\n>\n> two");
    expect(md([{ kind: "quote", plain: true, blocks: written("one\n\ntwo") }])).toBe("one\n\ntwo");
  });
});

describe("the HTML page", () => {
  const page = toHtml(
    doc([p("Hello")], {
      title: '</title><script>alert("x")</script>',
      picture: { url: "data:image/png;base64,AAAA", width: 2400, height: 800 },
      sections: [{ id: "picture", title: "Diagram", blocks: [{ kind: "picture" }] }],
    }),
  );

  it("has no script and loads nothing, and says so to the browser", () => {
    expect(page).not.toMatch(/<script|<link|@import|url\(|\son\w+=/i);
    expect(page).toContain("default-src 'none'; style-src 'unsafe-inline'; img-src data:");
    expect([...page.matchAll(/(?:src|href)="([^"]*)"/g)].map((m) => m[1])).toEqual(["data:image/png;base64,AAAA"]);
    expect(page).toContain("&lt;/title&gt;&lt;script&gt;");
  });

  it("prints a diagram with the summary while its text can be read there, or on the last page", () => {
    const at = (width: number, height: number, text?: number) => placeOnPaper({ url: "", width, height, text });
    expect(at(600, 200)).toBe("first");
    expect(at(900, 400, 11)).toBe("first");
    // The same size with smaller text on it, and too tall to go beside the summary.
    expect(at(900, 400, 9)).toBe("landscape");
    expect(at(2400, 800)).toBe("landscape");
    expect(at(500, 1400)).toBe("portrait");

    const order = (width: number) =>
      [
        ...toHtml(
          doc([], {
            picture: { url: "data:,", width, height: 200 },
            sections: (["picture", "components", "limits"] as const).map((id) => ({ id, title: id, blocks: [] })),
          }),
        ).matchAll(/<section id="(\w+)"/g),
      ].map((m) => m[1]);
    expect(order(600)).toEqual(["picture", "components", "limits"]);
    expect(order(2400)).toEqual(["components", "limits", "picture"]);
    expect(page).toContain('<main class="picture-last landscape">');
    expect(page).toContain("The diagram is on the last page.");
  });

  it("says the document's language and direction", () => {
    expect(toHtml(doc([], { locale: "ar", rtl: true }))).toContain('<html lang="ar" dir="rtl">');
  });

  it("breaks a word only where it's too long for its column", () => {
    expect(html([table({ name: "Message" })])).toContain("<td><bdi>Message");
    expect(html([table({ name: "payments.commands.deadletters.v2.retry" })])).toContain('<td class="long">');
  });

  it("says when there's no picture, or no Mermaid", () => {
    expect(html([{ kind: "picture" }])).toContain("No picture");
    expect(md([{ kind: "picture" }])).toBe("Too large");
  });
});
