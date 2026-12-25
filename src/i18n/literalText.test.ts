import { Linter } from "eslint";
import { expect, it } from "vitest";
// @ts-expect-error A plain JavaScript module: ESLint loads it as it is.
import local from "../../eslint-rules/no-literal-ui-text.js";

const linter = new Linter();
const flagged = (code: string) =>
  linter
    .verify(code, {
      plugins: { local },
      rules: { "local/no-literal-ui-text": "error" },
      languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
    })
    .map((m) => /^"(.*?)" is/.exec(m.message)?.[1] ?? m.message);

it.each([
  ["<b>Save</b>", ["Save"]],
  ['<b title="Save" />', ["Save"]],
  ['<b>{open ? "Hide" : "Show"}</b>', ["Hide", "Show"]],
  ['<b>{name || "Untitled"}</b>', ["Untitled"]],
  ['({ label: "Save", "aria-label": "Close" })', ["Save", "Close"]],
  ['notify("Saved"); announce(`Moved ${name}`); toast.error("Lost")', ["Saved", "Moved", "Lost"]],
  ['({ label: "#add" })', ["#add"]],
  ['({ text: "#abcde", bg: "#ffffff" })', ["#abcde"]],
])("flags the words in %s", (code, words) => {
  expect(flagged(code)).toEqual(words);
});

it.each([
  '<b>{t("menu.save")} · 3</b>',
  '<b>{"Kubernetes"}</b>',
  '({ text: "#e8ecf4", bg: "#fff" })',
  'notify(t("toast.saved")); toast.dismiss("id"); log("Saved")',
])("leaves %s alone", (code) => {
  expect(flagged(code)).toEqual([]);
});
