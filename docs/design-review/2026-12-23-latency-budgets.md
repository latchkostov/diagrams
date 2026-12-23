## Latency budgets

- **No new chrome.** Budgets reuse the existing simulation expectation editor (`SimPanel`) and the existing
  run-end callout (`NoteCallout`), keeping the toolbar and floating chrome budget unchanged. Runs without
  `p50` or `p95` ceiling expectations (`<` or `<=`) show nothing new.
- **Sensible defaults.** Switching an expectation's metric to `p50` or `p95` defaults the operator to `<=`
  without rewriting existing expectations.
- **Density and priority.** At most two budgets appear under the run result, sorted over-budget first so
  violations are never buried behind passing checks.
- **Honest wording.** Each row states the node, metric, measured ms, budget ms and explicit status words
  (`within budget` / `over budget`), so colour never carries meaning on its own. Node names and numbers are
  bidi-isolated. The hop line explicitly calls itself an average ("about X of Y ms on average"), never
  claiming percentiles compose across hops, and is omitted for source round-trips where upstream attribution
  does not apply.
- **Accessibility and layout.** Rendered as a heading-labelled `section` with an explicit list role inside
  the existing polite live callout. In the docked caption bar it takes its own row; the collapsed phone bar
  hides it until **Read note**.
- **Where it does not appear.** The read-only skill HTML viewer omits the run-end budget component and hop
  attribution helper to stay within the skill download budget.
- **Follow-ups.** Quick-add from the node inspector or action registry, round-trip hop attribution and a
  dedicated gallery example are tracked in `docs/backlog/2026-12-23-latency-budgets-followups.md`.
