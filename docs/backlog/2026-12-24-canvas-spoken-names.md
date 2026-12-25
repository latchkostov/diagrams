## Say the canvas's spoken names in the reader's language

A screen reader hears the canvas in English in every language: a node's name ("Order service, .NET Service,
processor"), a connection's ("Orders to Payments, request"), what the arrow keys announce ("2 of 9. 1 out, 2 in.") and a
dotted connection's own label ("4 settings · 2 secret"). The text is built in `src/canvas/convert.ts`,
`src/canvas/selection/useCanvasNavigation.ts` and `src/model/relations.ts`.

It needs about ten messages in the core catalog and about 0.4 kB in the canvas's first view, whose budget has under
0.1 kB left (`src/lib/bundleSplit.build.heavy.test.ts`). Free the space first, for example by moving the announcements to
a part that loads after the first view; the names themselves must be there at once. The names are cached by node, so they
must also follow a language change.
