## Compare versions: follow-ups

- **Ghosts between two layouts.** When the versions are laid out differently, a removed component is drawn at its old
  coordinates, which may be on top of something. Placing it by its matched neighbours would read better.
- **A connection's old way.** When an end moved, draw the old route as a ghost too.
- **A version saved in the cloud.** "The file as last saved" is offered for files on this device only: reading a provider
  needs a sign-in and a download.
- **From Your diagrams.** Selecting two entries there and comparing them, without opening either first.
- **Translations.** The `compare` messages are English until the next round. In Arabic and Hebrew the arrows in
  `compare.fromTo` and `compare.edgeName` must point left (their notes say so).
