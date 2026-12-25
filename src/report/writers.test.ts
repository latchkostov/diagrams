import { describe, expect, it } from "vitest";
import type { Block, Inline, ReportDocument } from "./document";
import { textBlocks } from "./diagramText";
import { escapeHtml, toHtml } from "./html";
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

  it("keeps right-to-left words in their place, and drops marks that reorder what follows", () => {
    const arabic = "خدمة الطلبات";
    expect(md([p({ name: arabic }, " (3)")])).toBe(`\u2068${arabic}\u2069 (3)`);
    expect(html([p({ name: arabic }, " (3)")])).toBe(`<p><bdi>${arabic}</bdi> (3)</p>`);
    // "Trojan source": an override would show gpj.exe as exe.jpg.
    expect(md([p({ name: "report\u202egpj.exe" })])).toBe("reportgpj.exe");
    expect(html([p({ name: "report\u202egpj.exe" })])).toContain("reportgpj.exe");
    // The marks around left-to-right names are only litter in a text file.
    expect(md([p("Callers: \u2068Orders\u2069")])).toBe("Callers: Orders");
  });

  it("drops control characters", () => {
    expect(escapeHtml("a\u0000b\u001b[31m\ufeff")).toBe("ab[31m");
    expect(escapeMarkdown("a\u0000b\u0007")).toBe("ab");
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

  it("gives a wide diagram its own landscape page, and a small one none", () => {
    expect(page).toContain('class="picture wide"');
    const small = { url: "data:,", width: 600, height: 200 };
    expect(toHtml(doc([{ kind: "picture" }], { picture: small }))).toContain('class="picture"');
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
