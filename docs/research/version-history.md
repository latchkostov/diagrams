# Version history

Roadmap feature 8, second half. Your diagram's earlier versions, on this device, without an account or a server: what did
this look like yesterday, before the agent changed it, what changed since, and give it back. It uses
[the comparison](compare-versions.md).

## What people get

- **File ▸ Versions ▸ Version history…** (also in Ctrl+K): the earlier versions of the open diagram, newest first. Each
  says when it is from, why it was kept or what you called it, and how it differs from now ("3 added, 1 changed").
- Choosing one opens the comparison of it with now, with **Restore this version** and **Open as a copy**.
- **Save a version…** keeps the diagram as it is now, with a name if you give it one. Any version in the list can be
  named later. A named one is never thinned out.

**The rule, as the app says it:** a version is kept when you come back to a diagram after a break, every 15 minutes while you
work, and before AI, a large deletion or a restore changes it.

## Decisions

### 1. When

What is kept is always _the state that is about to be replaced_, never the state that is on screen. The moment is a save
(the autosave, 300 ms after an edit), so there is no timer, nothing runs while nobody edits, moving the view keeps
nothing, and the list never holds a copy of now.

| Moment                                                                        | Why the version is kept   |
| ----------------------------------------------------------------------------- | ------------------------- |
| First edit after 10 minutes without one, also after days, a reload, elsewhere | You came back             |
| 15 minutes of work since the last one                                         | While you worked          |
| Before the first of a run of changes by AI or an agent                        | Before an AI change       |
| Before a save with at least 5 components and half of all fewer                | Before a large deletion   |
| Before a restore                                                              | Before a restore          |
| First edit of an example or an opened file                                    | As it was opened          |
| Before a tab writes over what another tab saved                               | From another tab          |
| Before "Clear saved edits" on a diagram that won't open                       | Before edits were cleared |

What AI or a restore replaced belongs to one document and to its next save. When there is nothing to save (a restore undone
at once), or the edit was refused, it's dropped. Several AI changes in one save keep the state before the first of them.

An agent works in many small calls. Its run gives one version, not twenty: the next one comes after a person's edit or a
break. An import never replaces a diagram (it always opens as a new one), so there is nothing to keep before it.

A state equal to the newest version isn't kept twice. Blank diagrams aren't kept.

### 2. Where, and what a history hangs on

IndexedDB, in a database of its own (`livediagrams-versions-v1`). Diagrams themselves stay in `localStorage`, which has
room for about 5 MB: a history there would crowd out the diagrams.

A history hangs on **the entry in Your diagrams** (its `my-…` id), which never changes while the diagram exists:

| What happens                 | The history                                                                                        |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| Renamed, saved to a file     | Stays                                                                                              |
| Duplicated, opened as a copy | The copy starts its own                                                                            |
| The file is opened again     | That is a new entry, so it starts its own. The file has none in it                                 |
| Opened from a link           | None, until **Save a copy** makes it one of your diagrams                                          |
| Shared in a room             | An editor's copy has its own history on their device. A view-only guest's has none while connected |
| Two tabs                     | One history. The same state offered by both is kept once, in one transaction                       |

### 3. How much

Measured on six kinds of diagrams with 1,000 components: 157–359 KB of JSON, 16–62 KB compressed (gzip, in the browser).

- Everything from the last 2 days, then one a day for 60 days, one a week for a year, one a month after that. At most 200
  automatic versions of one diagram. A year of daily work is about 180 versions: 3–11 MB with 1,000 components.
- 40 MB for all diagrams together. When that's reached, the oldest automatic versions go first, whichever diagram they are
  from. The newest version of each diagram goes last, and a named one never goes by itself.
- Named versions may take 30 MB, so there is always room for automatic ones. After that, saving a version says to delete one.
- **Storage full:** half of the automatic versions go and it tries once more. None go unless the new one is kept. If it's still full the app says so once and
  carries on. The diagram is saved first, in other storage, and never waits for its history.

### 4. Privacy

- **Private diagrams keep nothing.** Making a diagram Private removes its versions at once and says how many. Turning
  Private off again before the page closes brings them back: a click on a switch shouldn't lose a named version.
- **Until they are deleted, a mark says so.** Marking private and deleting write it to `localStorage` at once
  (`diagrams.versions-to-forget.v1`, a random value without the diagram's name). If the page closes first, the next visit
  finishes the job quietly. If the code for it can't be downloaded or the browser fails, the app says that the versions
  couldn't be deleted yet.
- **A guest who may only view a room keeps no earlier versions while connected.** Their copy shows the room's diagram as it
  is now. What the others took out again is not theirs to keep. The dialog says so. Once they leave, the copy is theirs, and
  its history starts with their first change. An editor's device keeps versions as usual.
- **Password-protected links** open in the slot for shared diagrams, which has no history. Nothing readable is added. Once
  someone chooses **Save a copy** it is an ordinary diagram, stored readable like all of them.
- **Deleting a diagram** deletes its versions. Undo brings both back.
- **Clear everything on this device** deletes the database's contents in the same step as everything else, and the dialog
  lists them. A tab that hasn't heard yet can't write one back (the storage generation, as for rooms).
- **Review comments aren't part of a version.** They are a conversation, not the design: restoring last week's design must
  not delete this week's answers. So a version is kept without them (also what's put aside as the page
  closes), a restore leaves them as they are, a copy opened from a version has none, and "Remove all comments" has nothing
  to remove here. Changing only comments, or what's collapsed, keeps no version. One that was due then is kept with the
  next change of the diagram, also after a reload: until then `localStorage` has its reason and time
  (`diagrams.version-owed.v1:…`), nothing of the diagram. A break ends a run of AI changes, also when a comment came first.
- A version never leaves the device: files, links, rooms, exports and embeds are made from the diagram, which doesn't
  know its history.

### 5. Looking and restoring

- The difference shown is with **now**, and is worked out when the row is on screen. So it's always right, also after the
  versions between were thinned out, and it's what the comparison then shows.
- A restore is one edit: one Undo step, also in Live and in a room (where the others see it as an edit of yours). Somebody
  who may only view gets the room's usual reason, and nothing changes.
- What you leave is kept first, as "Before a restore". Undo and that version are two ways back.

### 6. Finding it

The File menu was full (12 entries where cloud storage is offered), so **Compare versions…** moves into **Versions ▸**, with
**Version history…** and **Save a version…**. No control on screen is new.

## How it runs

`src/versions/hook.ts` is all that is always loaded: the save tells it that a diagram is about to be overwritten. The first
time, it keeps that text in memory and loads `recorder.ts`, which decides from then on. `store.ts` compresses and writes when
the browser is idle. If the page closes before that, the text goes to `localStorage` for a moment (only when there is
plenty of room) and is picked up on the next edit. In a build with rooms, the room tells the hook whether this person may
only view.

## Edge cases

| Case                                          | What happens                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------------- |
| A damaged version, or one from a newer app    | Its row says it can't be read. It can be deleted, nothing else is affected   |
| A version from before a format change         | Read like an old file, with the same upgrades                                |
| A stencil that no longer exists               | As in any file: the component stays, drawn as unknown                        |
| The clock was set back, or ahead              | Order is the order of keeping. A date in the future counts as today          |
| Hundreds of versions                          | 40 at a time                                                                 |
| A name being typed while restoring            | The dialog takes the focus, so the edit is finished first                    |
| Examples never edited, blank diagrams         | The dialog says when a history starts                                        |
| Tutorials, challenges, the Lab, embeds, Watch | No history: they don't save to Your diagrams, and the menu entry isn't there |
| IndexedDB blocked                             | The dialog says so and offers no saving; nothing else changes                |
| Made private in another tab                   | The dialog says that private diagrams keep none, not that this one is empty  |
| Deleted in another tab                        | The app leaves the diagram, and the dialog closes with it                    |

## Left out

History across devices, branching and merging, a room's history on a server, blame per component
([backlog](../backlog/2026-12-25-version-history-followups.md)).
