## Open a Mermaid sequence diagram

- **Paste or open a `sequenceDiagram`** as you would a flowchart. Participants become components, and calls become
  connections named after their first message. Calls that are made again share one connection, and a reply isn't a second one.
  `-)` is a message that nobody waits for.
- **One line says what was left out**: the order of the steps, loops, conditions, notes and so on. A sequence shows one
  request, and a diagram shows who calls whom.
- **Nothing goes wrong in silence.** Lines that can't be read are counted and named, and the rest still opens. Mermaid
  takes a `#` for a comment, so “Issue #42 fixed” becomes “Issue”: the message shows what was cut off.
- **Names such as `front-xray`, `Box` or `a@b.com` stay whole**, also where Mermaid itself refuses them.
- **Mermaid in Markdown opens too**, flowcharts included: paste a whole README, or open its `.md` or `.markdown` file. With several
  diagrams in it, the first one that can be read opens, and the message says so.
- Mermaid files with a setup block over several lines (`%%{init: …}%%`) are recognised now, and an error names the line
  of the file, also after a title block.
