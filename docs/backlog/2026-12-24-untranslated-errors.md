## Errors that are still English in every language

The lint rule can't see text that is thrown or kept in a variable. A scan of the string literals in `src` found these
that people can still read in English:

- What is wrong with an opened or imported file: `src/interop/native.ts`, `src/interop/formats.ts` and the draw.io,
  Mermaid, XML and infrastructure readers. Agents get the same text from the skill's scripts, so it must stay English
  there: have the readers return a code and its values, and word it where it's shown.
- The AI panel's errors about a model's reply: `src/ai/ui/reply.ts`, `src/ai/ui/apply.ts` and `Advanced.tsx`.
- "This browser can't…" errors from compression, encryption and image export, and from the video recorder.
- A shared session's connection and signing errors, and the "Free play" title that a shared Live run sends to others
  (`src/collab/room/liveShare.ts`): the reader's side should word it.
