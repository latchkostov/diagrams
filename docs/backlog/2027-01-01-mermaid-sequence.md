## Mermaid sequence diagrams: what's left

- **Play the steps.** The order, loops and conditions could become a saved simulation. This is the largest part.
- **Boxes as boundaries.** `box Back end … end` names a group of participants, which is what a boundary is.
- **Notes as notes** beside their component.
- **Which solid arrows are replies.** `B->>A` after `A->>B` is drawn as a call of its own. Only an activation that ends
  (`B->>-A`) is read as a reply, and `deactivate B` on the next line isn't looked at.
- **Choose a diagram** when a page of Markdown has several, as draw.io files with several pages do. Now the first one opens.
- **All of a long message.** A connection's name ends at 60 characters. The rest could go to its description.
- **Entity codes.** About 30 names are read (`#quot;`, `#hearts;`), and any number. Another name stays as it's written.
- **Translate the new messages** (`mermaidImport`), and `fileDialog.liveDiagramsJSONDrawioXMLAMermaid`, which now names
  sequence diagrams.
