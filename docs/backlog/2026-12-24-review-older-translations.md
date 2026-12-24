## Review the older translations

The first language batches (#88, #96, #99, #100 and #103) translated many short labels without their context. Each is
a real word, so `pnpm i18n check` passes, but it is the wrong one:

- `fileDialog.live` ("Live") is the verb "to live" in Italian, Russian, Korean and others.
- `password.show` ("Show") is a performance in Spanish; Czech and Finnish still show English.
- `fileDialog.open` ("Open") reads "is open" instead of the action in Polish, Greek and others.
- `htmlExport.light` ("Light") is a lamp in Indonesian and "not heavy" in Finnish.
- The stencil descriptions often read as raw machine output, with wrong grammar or senses. German renders "leaf and
  spine switches" with the words for a plant leaf and a backbone, and Ukrainian renders `stencil.subtitleEdge` as
  "country".

Review every non-tutorial message that predates the 2026-12-24 batch, about 2,050 per language, starting with the
buttons and the 412 stencil strings. Give the translator each message's place in the app, not only its English text.

Glossary changes to make first:

- **Greek:** `message` and `retry` reject correct inflected forms (`μηνυμάτων`, `επαναλήψεων`), so sentences were
  written around them. Add the stems to `match`, then restore the natural phrasing.
- **Lithuanian:** `retry` rejects the noun `kartojimas`.
- **Hungarian:** `queue` forces `üzenetsor` (a message queue) for requests waiting inside a service, where
  `várakozási sor` is natural.
