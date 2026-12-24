// local/no-literal-ui-text: no hard-coded words people read, in any of src (eslint.config.js lists the exceptions;
// docs/I18N.md). Words go through t("key") (src/i18n). It flags:
//   - JSX text with letters: <span>Save</span>
//   - text attributes: title, aria-label, placeholder, alt, label, subtitle
//   - text properties of objects (menu rows, toasts): title, label, desc, text, subtitle, message, placeholder,
//     aria-label
//   - what a component shows from an expression: <span>{open ? "Hide" : "Show"}</span>
//   - what a toast or a screen reader says: notify("Saved"), toast.error("…"), announce("…")
// Words in a variable first (const TIP = "…") aren't seen.
// Names that are the same in every language (brands, file formats) can stay, with a disable comment that says why:
//   // eslint-disable-next-line local/no-literal-ui-text -- a product name

const ATTRIBUTES = new Set(["title", "aria-label", "placeholder", "alt", "label", "subtitle"]);
const PROPERTIES = new Set(["title", "label", "desc", "text", "subtitle", "message", "placeholder", "aria-label"]);
/** `notify("…")` and `announce("…")`, by name; `toast`'s own, by method. */
const SPEAKERS = new Set(["notify", "announce"]);
const TOASTS = new Set(["info", "success", "error", "busy"]);
const WORDS = /\p{L}{2,}/u;
const COLOUR = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;

/** The literal text of a string or template literal node (without placeholders); null for anything else. */
function literalText(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") return node.quasis.map((q) => q.value.cooked ?? "").join(" ");
  return null;
}

/** A theme's `text: "#e8ecf4"` is a colour: in an object with other colours, never on its own ("#add" is a word too). */
const isThemeColour = (property) =>
  COLOUR.test(literalText(property.value) ?? "") &&
  property.parent.properties.some((p) => p !== property && COLOUR.test(literalText(p.value) ?? ""));

const rule = {
  meta: {
    type: "problem",
    docs: { description: "Words people read go through the i18n catalog (src/i18n, docs/I18N.md)." },
    messages: {
      literal: '"{{text}}" is UI text: add it to src/i18n/en.ts and use t("…") (docs/I18N.md).',
    },
    schema: [],
  },
  create(context) {
    const report = (node, text) =>
      context.report({ node, messageId: "literal", data: { text: text.trim().slice(0, 40) } });
    const check = (node, value) => {
      const text = literalText(value);
      if (text !== null && WORDS.test(text)) report(value, text);
      else if (value?.type === "ConditionalExpression") {
        check(node, value.consequent);
        check(node, value.alternate);
      } else if (value?.type === "LogicalExpression") check(node, value.right);
    };
    return {
      JSXText(node) {
        if (WORDS.test(node.value)) report(node, node.value);
      },
      JSXAttribute(node) {
        const name = node.name.type === "JSXIdentifier" ? node.name.name : null;
        if (!name || !ATTRIBUTES.has(name) || !node.value) return;
        if (node.value.type === "Literal") check(node, node.value);
        else if (node.value.type === "JSXExpressionContainer") check(node, node.value.expression);
      },
      Property(node) {
        const key =
          node.key.type === "Identifier" ? node.key.name : node.key.type === "Literal" ? node.key.value : null;
        if (typeof key === "string" && PROPERTIES.has(key) && !isThemeColour(node)) check(node, node.value);
      },
      JSXExpressionContainer(node) {
        // A choice between words. A lone literal in braces, {"Kubernetes"}, is a name written that way on purpose.
        if (node.parent.type !== "JSXAttribute" && /^(Conditional|Logical)Expression$/.test(node.expression.type))
          check(node, node.expression);
      },
      CallExpression(node) {
        const { callee } = node;
        const speaks =
          callee.type === "Identifier"
            ? SPEAKERS.has(callee.name)
            : callee.type === "MemberExpression" &&
              callee.object.type === "Identifier" &&
              callee.object.name === "toast" &&
              TOASTS.has(callee.property.name);
        if (speaks) check(node, node.arguments[0]);
      },
    };
  },
};

export default { rules: { "no-literal-ui-text": rule } };
