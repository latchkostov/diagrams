## Live evidence and tutorial sandbox follow-ups

- T08.01 / T08.02 fixed: room membership observations follow the mounted editor. Pending joins keep their initiating cancellation owner; a completed admission survives its editor handoff. A connected lesson runner covers consent cancellation, denied admission, pending Exit/navigation, admitted joins and Leave for both roles.
- T09.01 fixed: lesson references use the sandbox's stored node and simulation names by stable identity, including after creation, renaming and switching language. Rename instructions retain their requested values. Nine Arabic instructions now translate those references with bidi isolation.
- T16.01 fixed: a verified retry fix also requires healthy relevant retried sibling calls in the recovery sample. One recovering connection cannot conceal an unhealthy sibling.
- T18.01 fixed: run-chart grid work is bounded by display width, with cached ticks until the displayed window or width changes. Short-run labels remain the same.
- T19.01 / T19.02 fixed: evidence comparisons retain nested reference shortcuts and compare projected fields without eagerly serializing unchanged props or simulations. Regressions count descendant reads at 64 and 512 entries.
- R-b13ec92197 fixed: the Dev compression flag is tested through the real worker against distinct ordinary and optimized archives, including extracted payload bytes.

Each fix has a regression checked with its implementation temporarily removed. No item needs a product decision. No simulation-engine source changed, and no new control or simulation feature is introduced.

The only intentionally changed golden is `node/i18n/catalogs.json`: Arabic fallbacks decrease from 1,848 to 1,839 and its tutorials-area fingerprint changes for the nine translations. Diagram, simulation, planning and export goldens remain unchanged. Generated full-skill viewer assets are refreshed without a plugin version change.
