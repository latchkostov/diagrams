## Smaller skill ZIP via read-only viewer exclusions

The read-only HTML and platform viewer builds now exclude unreachable editing, collaboration, context-menu, host-bridge and local-library modules, reducing the downloadable agent skill ZIP from 828,840 B to 804,456 B (24,384 B saved; 24,400 B headroom below the 828,856 B margin cap and 30,544 B below the unchanged 835,000 B cap).

Excluded groups and ZIP savings: Markdown and inline annotation editors (3,283 B), collaboration presence layer and CSS (751 B), live context-menu actions, custom injection, cache-origin menu, edit-mode capacity and unreachable live shells (7,034 B), canvas context-menu builders, action registry, edit commands and rail drag-drop (2,619 B), unreachable editor chrome and host bridges (2,704 B), browser diagram library storage, autosave and examples catalog (6,885 B), and the editing zoom toolbar and minimap while retaining `ZoomVar` and `DotGrid` (1,108 B).

No app behaviour, download budgets, parity goldens or plugin versions changed.
