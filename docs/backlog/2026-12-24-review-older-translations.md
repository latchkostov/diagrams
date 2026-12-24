## Review the older translations

The first language batches (#88, #96, #99, #100 and #103) translated many strings without their context. Each is a real
word, so `pnpm i18n check` passes, but it is often the wrong one. The 999 labels of up to four words and the 379 stencil
strings are corrected in every language. Still to do:

- **Longer app sentences:** 672 per language that are older than the 2026-12-24 batch. They come from the same batches
  and have the same faults: uninflected nouns, raw machine output and wrong senses.
- **Tutorials:** correct the old translated steps while translating the remaining ones. Known examples: Hungarian
  `tutorials.kafkaTopic.producerName` says "sequence service" for the order service, and quoted labels often lack
  quotation marks, so a sentence can read as if the label were part of it.

Give the translator each message's place in the app, not only its English text. When a label changes, change every
sentence that quotes it.
