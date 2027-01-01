import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import jsxA11y from "eslint-plugin-jsx-a11y";
import local from "./eslint-rules/no-literal-ui-text.js";

/**
 * Words people read go through src/i18n (docs/I18N.md): local/no-literal-ui-text keeps new hard-coded ones out of the
 * whole app. These are the files it skips, by reason. A single word elsewhere (a format's name, text saved in a file)
 * gets an eslint-disable comment with its reason instead, so the rest of its file stays covered.
 */
const ENGLISH_ONLY = [
  // Never shown to people using the app: tests, their fixtures, the Lab, benchmarks and evals.
  "src/**/*.test.*",
  "src/test/**",
  "src/lab/!(FilePrompts).tsx",
  "src/lab/*.ts",
  "src/**/*Lab.tsx",
  "src/live/labDiagrams.ts",
  "src/collab/lab/**",
  "src/collab/transport/conformance.ts",
  "src/interop/storage/testProvider.ts",
  "src/bench/**",
  // Read by tests only: which settings monthly use counts, and the setups it is compared with playback on.
  "src/cost/counted.ts",
  "src/cost/fixtures/**",
  "src/ai/evals/**",
  "src/ai/ondevice/OnDeviceEvals.tsx",
  // Read by agents and models, not people: schemas, descriptions and the on-device model's examples.
  "src/ai/describe.ts",
  "src/ai/webmcp/publicSchemas.ts",
  "src/ai/ondevice/examples.ts",
  "src/model/diagramSchema.ts",
  // The names a pattern's parts get in the person's file, English like every name the app writes there.
  "src/patterns/catalog.ts",
  // What the checks tell agents, the same English everywhere. The Checks card says it again in the reader's language
  // (src/checks/presentation.ts, rulePresentation.ts), so text added here needs a message there.
  "src/checks/rules/**",
  "src/checks/*Findings.ts",
  "src/checks/{cacheProbe,context,kinds,messageLoopFix,scaleFix}.ts",
  // Read by the developer of a page that embeds a diagram (docs/EMBEDDING.md): the protocol's errors.
  "src/interop/embed/hostProtocol.ts",
  "src/interop/embed/hostReducer.ts",
  // The exported HTML viewer is an English file.
  "src/export/viewer/**",
  // The owner's local-only diagrams.
  "src/examples/private/**",
];

/** React Flow's viewport writers. */
const CAMERA_CALLS = "/^(setViewport|setViewportConstrained|fitView|fitBounds|setCenter|zoomTo|zoomIn|zoomOut|panBy)$/";
const CAMERA_MESSAGE =
  "Only the camera controller moves the viewport (src/canvas/camera). Dispatch a camera event with its cause instead, and add a policy row for new behaviour (src/canvas/camera/index.ts explains how).";

/** The camera's viewport selectors, for the canvas block below (which replaces the camera block's rule there). */
const CAMERA_RESTATED = [
  {
    selector: `CallExpression[callee.property.name=${CAMERA_CALLS}]:not([callee.object.name="editor"]):not([callee.object.property.name="editor"])`,
    message: CAMERA_MESSAGE,
  },
  { selector: `CallExpression[callee.name=${CAMERA_CALLS}]`, message: CAMERA_MESSAGE },
];
const FOCUS_MESSAGE =
  "Only the focus controller moves keyboard focus in the canvas (src/canvas/interaction). Dispatch an interaction event with its cause instead, and add a focus policy row for new behaviour (src/canvas/interaction/index.ts explains how).";
const MENU_MESSAGE =
  "Menus, the shortcuts dialog and the canvas's Tab stop change through the interaction controller (openMenu / closeMenu with a reason, focus events), never a state setter.";
const INTERACTION_RULES = [
  { selector: 'CallExpression[callee.property.name="focus"]', message: FOCUS_MESSAGE },
  { selector: "CallExpression[callee.name=/^set(Menu|ShortcutsOpen|FocusId)$/]", message: MENU_MESSAGE },
];
/**
 * Focus that stays inside one component, allowed outside src/canvas/interaction:
 * - inspector/fields.tsx: a segmented control moves focus among its own radio buttons (the ARIA radio group's
 *   arrow keys), and an inert note's Remove button hands focus to its own section as it removes itself.
 * - SheetResizeHandle.tsx: the handle focuses itself on a press, so its arrow keys resize the sheet it belongs to.
 * - live/TraceCard.tsx: a waiting card that becomes a journey keeps focus on its own hop list.
 * - live/BottleneckCallout.tsx: the bottleneck callout keeps focus on itself when its own action button goes (the
 *   trouble callout's return to the canvas is row L3).
 */
const FOCUS_LOCAL = [
  // The tool rail's roving arrows stay within its own buttons; cross-surface moves use policy row T1.
  "src/canvas/chrome/ToolRail.tsx",
  // Dock tabs use the ARIA tablist's local roving keyboard focus.
  "src/canvas/inspector/DockTabs.tsx",
  "src/canvas/inspector/fields.tsx",
  "src/canvas/SheetResizeHandle.tsx",
  // Notices a drag that a summary does not allow, to say why; it owns no gesture.
  "src/canvas/summary/SummaryLayer.tsx",
  "src/live/TraceCard.tsx",
  "src/live/BottleneckCallout.tsx",
];

// Legacy drags remain local until migrated: insertion/membership, box selection, shape and sheet resizing.
const POINTER_LOCAL = [
  "src/canvas/placement/useDragPlacement.ts",
  "src/canvas/selection/useBoxSelection.ts",
  "src/canvas/shapes/useShapeResize.ts",
  // Smart guides observe a node drag owned by React Flow; settled selection observes release only.
  "src/canvas/useSmartGuides.ts",
  "src/canvas/selection/useSettledSelection.ts",
  "src/canvas/SheetResizeHandle.tsx",
  // Notices a drag that a summary does not allow, to say why; it owns no gesture.
  "src/canvas/summary/SummaryLayer.tsx",
];
const POINTER_RULE = {
  selector: 'CallExpression[callee.property.name="addEventListener"][arguments.0.value=/^pointer(move|up|cancel)$/]',
  message:
    "Pointer gestures belong to src/canvas/interaction/usePointerGesture.ts. Add a gesture event and machine row instead of local listeners.",
};

export default tseslint.config(
  {
    ignores: [
      "dist",
      "dist-viewer",
      "services/*/dist/**",
      "integrations/confluence-forge/dist/**",
      "tests/.output",
      "src/examples/private/**",
      "**/*.gen.cjs",
      // Generated by `pnpm schemas`: the app's validator, layout and HTML export injection, bundled for the agent skill.
      "skills/livediagrams-full/scripts/lib/app.mjs",
      "skills/livediagrams-full/scripts/lib/inject.mjs",
      "skills/livediagrams-full/scripts/lib/viewer-*.js",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ["src/**/*.{ts,tsx}", "integrations/confluence-forge/src/**/*.ts"],
    languageOptions: { globals: globals.browser },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh, "jsx-a11y": jsxA11y },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}", "integrations/confluence-forge/src/{view,configure,attachments,dom,preview}.ts"],
    ignores: ENGLISH_ONLY,
    plugins: { local },
    rules: { "local/no-literal-ui-text": "error" },
  },
  {
    // One writer for the canvas viewport: src/canvas/camera (see its index.ts), Live and slow motion included.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/canvas/camera/**", "src/**/*.test.*"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: `CallExpression[callee.property.name=${CAMERA_CALLS}]:not([callee.object.name="editor"]):not([callee.object.property.name="editor"])`,
          message: CAMERA_MESSAGE,
        },
        { selector: `CallExpression[callee.name=${CAMERA_CALLS}]`, message: CAMERA_MESSAGE },
      ],
    },
  },
  {
    // One writer for keyboard focus and menus in the canvas: src/canvas/interaction (see its index.ts). A later
    // no-restricted-syntax replaces an earlier one for the same files, so this restates the camera's selectors.
    // Live (src/live) is a mode of the canvas: its keys, popovers, panels and focus returns go through it too.
    files: ["src/canvas/**/*.{ts,tsx}", "src/live/**/*.{ts,tsx}"],
    ignores: ["src/canvas/interaction/**", "src/canvas/camera/**", "src/**/*.test.*", ...FOCUS_LOCAL],
    rules: { "no-restricted-syntax": ["error", ...CAMERA_RESTATED, ...INTERACTION_RULES] },
  },
  {
    // The camera's own files move the viewport, never keyboard focus (useMoveHandlers closes menus through the
    // callback the canvas hands it).
    files: ["src/canvas/camera/**/*.{ts,tsx}"],
    ignores: ["src/**/*.test.*"],
    rules: { "no-restricted-syntax": ["error", INTERACTION_RULES[0]] },
  },
  {
    files: ["src/canvas/**/*.{ts,tsx}"],
    ignores: ["src/canvas/interaction/**", "src/canvas/camera/**", "src/**/*.test.*", ...POINTER_LOCAL, ...FOCUS_LOCAL],
    rules: { "no-restricted-syntax": ["error", ...CAMERA_RESTATED, ...INTERACTION_RULES, POINTER_RULE] },
  },
  {
    files: ["src/canvas/CanvasView.tsx"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "inspector/.*(?:Fields|Panel)(?:\\.tsx)?$",
              allowTypeImports: true,
              message: "Inspector feature UI must load through a registered lazy surface.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["tests/e2e/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[value=/^Control\\+/]",
          message:
            "Use ControlOrMeta for the platform's primary modifier. Disable inline with a reason for deliberate literal Ctrl shortcuts.",
        },
        // Canvas navigation (Ctrl+Alt+arrows, ] and [) is Control on a Mac too: ⌘⌥ does nothing there.
        ...["Literal[value=/^ControlOrMeta\\+Alt\\+/]", "TemplateElement[value.raw=/^ControlOrMeta\\+Alt\\+/]"].map(
          (selector) => ({
            selector,
            message: "No shortcut is Mod+Alt: canvas navigation is literal Control+Alt on every platform.",
          }),
        ),
      ],
    },
  },
  {
    // The static pages' scripts (theme, sign-in redirect, skill page): plain browser scripts.
    files: ["public/**/*.js"],
    languageOptions: { globals: globals.browser, sourceType: "script" },
  },
  {
    // The host page that tests/e2e/host-embed.spec.ts serves on another origin.
    files: ["tests/fixtures/**/*.js"],
    languageOptions: { globals: globals.browser, sourceType: "script" },
  },
  {
    // The <live-diagram> web component: a standalone ES module that runs on other sites' pages.
    files: ["public/embed/**/*.js"],
    languageOptions: { globals: globals.browser, sourceType: "module" },
    rules: { "@typescript-eslint/no-unused-vars": ["error", { varsIgnorePattern: "^_" }] },
  },
  {
    files: [
      "tests/**/*.ts",
      "*.config.ts",
      "*.config.js",
      "scripts/**/*.ts",
      "services/**/*.ts",
      "integrations/confluence-forge/*.mjs",
      "integrations/confluence-forge/build.ts",
      "skills/**/*.mjs",
      "eslint-rules/**/*.js",
    ],
    languageOptions: { globals: globals.node },
  },
);
