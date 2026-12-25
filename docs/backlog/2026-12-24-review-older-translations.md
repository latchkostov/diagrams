## Translate the tutorials and review their older steps

The first language batches (#88, #96, #99, #100 and #103) translated many strings without their context. Each is a real
word, so `pnpm i18n check` passes, but it is often the wrong one. The app text translated so far is now corrected in every
language: the labels, the stencils and the longer sentences. The Live view, slow motion, traces and Checks came later and
are still to be translated. The tutorials are left:

- **About 960 strings per language are still English.**
- **About 650 older ones need a review.** Known examples: Hungarian `tutorials.kafkaTopic.producerName` says "sequence
  service" for the order service, and quoted labels often lack quotation marks, so a sentence can read as if the label
  were part of it.
- **Form of address:** the Spanish and Simplified Chinese tutorials use the formal "you" where the app doesn't.
- **Size:** the full tutorials add up to about 50 KB gzip to the largest languages. They load only with the tutorials, but
  the total budget in `scripts/locale-budget.mjs` has to be raised on purpose, with the reason.

Give the translator whole lessons in step order, not single strings. When a label changes, change every sentence that
quotes it.
