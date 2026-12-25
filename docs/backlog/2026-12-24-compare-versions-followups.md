## Compare versions: follow-ups

- **Ghosts between two layouts.** When the versions are laid out differently, a removed component is drawn at its old
  coordinates, which may be on top of something. Placing it by its matched neighbours would read better.
- **A connection's old way.** When an end moved, draw the old route as a ghost too.
- **A version saved in the cloud.** "The file as last saved" is offered for files on this device only: reading a provider
  needs a sign-in and a download.
- **From Your diagrams.** Selecting two entries there and comparing them, without opening either first.
- **Translations.** The `compare` messages are English until the next round.
- **Arrows elsewhere in Arabic and Hebrew.** The comparison writes "before → after" in reading order. Older messages
  (`planning.upgradeNode`, `hover.edge`) still have a "→" in right-to-left text, which reads the wrong way round.
