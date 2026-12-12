## Restore canvas bundle headroom

The app build omits D3's unused attribute, style and text transition helpers. Camera movement still
uses the original zoom/custom tweens, scheduler, easing, completion and interruption code. No new
download boundary is introduced, and connection previews and camera rounding are unchanged.

Same-checkout production measurements against master `94f521475`, gzip level 9 (ZIP is archive bytes):

| Bundle              |    Before |     After | Freed |
| ------------------- | --------: | --------: | ----: |
| Canvas first view   |   370,702 |   369,003 | 1,699 |
| Live, beyond canvas |   124,146 |   124,131 |    15 |
| Startup             |   163,458 |   163,454 |     4 |
| Entry               |       418 |       416 |     2 |
| Total JavaScript    | 4,325,785 | 4,323,842 | 1,943 |
| Full plugin ZIP     |   827,390 |   827,390 |     0 |

All limits and reserves stay fixed. Canvas has 1,709 bytes below the existing 370,712-byte reserve
ceiling, or 13,997 bytes below the 383,000-byte budget. No output golden is changed or rerecorded.

Rejected: a new lazy chunk (unnecessary loading/focus/export risk), broad constant-inlining changes
(startup and Live grew), and specializing React Flow's numeric interpolation (more dependency
adaptation than needed to recover the required 1.5 KB, with a small startup increase).

The build regression checks both collaboration configurations and fails when the optimization is
removed. Dependency-entry checks deliberately fail if D3's registration layout changes, requiring
review rather than silently applying an outdated adaptation.
