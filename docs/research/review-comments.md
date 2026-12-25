# Review comments

Status: first half of roadmap feature 8. The second is [version history](version-history.md). Merging two copies comes later.

## What people get

- Comment on a component, connection, boundary, note or other annotation, or on any place on the canvas: right-click,
  M, or Ctrl+K.
- A small marker shows where open threads are. Opening one shows the conversation beside the thing: reply, edit or
  delete what you wrote, resolve, reopen.
- One list of all threads, open ones first, that leads to each.
- Comments are in the file. Whoever gets the file or the link sees them and can answer, and sends them back the same way.
  In a live room they travel like every other edit. No server, no account.
- A diagram without comments looks exactly as before and loads nothing more.

## The file

One optional top-level field, `comments`. A file without it is unchanged to the byte.

```json
"comments": [
  {
    "id": "k3f9x2m7q1ab",
    "target": "orders-api",
    "targetName": "Orders API",
    "status": { "resolved": true, "by": "Ben", "time": "2026-12-24T10:05:00.000Z" },
    "messages": [
      { "id": "p0d8…", "by": "Ana", "time": "2026-12-24T09:58:12.000Z", "text": "Does this retry?" },
      { "id": "w71c…", "by": "Ben", "time": "2026-12-24T10:04:40.000Z", "text": "Yes, 3 times.", "edited": "…" },
      { "id": "zz20…", "time": "2026-12-24T10:04:50.000Z", "deleted": "2026-12-24T10:04:58.000Z" }
    ]
  }
]
```

- **Where it hangs.** `target` is the id of a component, connection, boundary or annotation (ids are unique across all of
  them). Without a target, `x` and `y` are a place on the canvas. With neither, the thread is about the whole diagram.
- **`targetName`** is what the thing was called when the thread started. It's shown only when the thing is gone.
- **`status`** is one value with its own time, so of "resolved" and "reopened" the later one counts.
- **Deleted messages** keep id and time, never the text or the name. See "Two copies". Once all of a thread's messages are
  deleted, only its id and theirs stay: not what it was on, what that was called, or who resolved it.
- **Unknown fields** of a thread, its status or a message stay, as everywhere in the format.

Limits: 500 threads, 2,000 messages together, 2,000 characters a message, 60 a name. When a file has more, the oldest are
read, with a warning; the editor stops before. Malformed threads and messages are skipped with a warning, a missing or
repeated id gets a new one, and a message without a usable time takes the time of the one before it. The order is always
by time, then id, so every reader writes the same file.

Control characters and marks that turn the direction of the text around are removed. A name also loses every invisible
character, so nobody is called nothing, or almost the same as somebody else. Comment text keeps the joiners that emoji
and Persian words are made with.

Versions of the app from before comments carry the field along unread: they keep unknown top-level fields when they save.

## Decisions

**When the thing changes**

| What happens                              | The thread                                                                                                                                                                     |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Its thing is deleted                      | Stays in the file and in the list, as "Orders API (deleted)". Nothing in the comments changes, so Undo puts it back where it was. A short notice says where the comments went. |
| Duplicated, copied, pasted                | The copy has no comments. The original keeps its own.                                                                                                                          |
| Its boundary is removed                   | Threads on the things inside are untouched; those on the boundary are like any deleted thing.                                                                                  |
| A zone becomes a boundary, or back        | Moves along, though the id is new.                                                                                                                                             |
| A component is inserted into a connection | Stays with the first half.                                                                                                                                                     |
| A new thing is added later                | It never gets the id of a deleted thing that still has comments. Otherwise it would inherit them.                                                                              |

**Agents.** An agent that rewrites the whole file through the app can't remove or change comments: what's in the diagram now
always wins. A file edited outside the app keeps them if the agent keeps the field; the skill and the format reference say
to leave it alone, as they do for `checks`.

**Two copies.** Ids are random, so two people's threads and messages never collide. Two copies can later be merged
without loss and without asking: all threads and messages of both, by id; the later edit, the later status; a deletion wins.
That is why a deleted message leaves its id behind: without it, a merge would bring it back. "Remove all comments" removes
that too. The merge itself isn't built here.

**A room.** Every message, status and thread is its own shared value, so two answers at the same moment both stay. They
live under reserved keys of the room's existing `meta` map. A new container would make tabs with an older version refuse the
update and drop the person who sent it; keys they don't know are simply ignored.

What's deleted there is gone: from the room's document, from the copy kept for recovery, and from what the next person to
join gets. That's why comments are no part of Undo in a room. Undo keeps what it could bring back in the shared document,
where anyone in the room could read it. The notice after deleting has its own Undo, which writes the words again from this
tab's memory while it's shown. An edited message's earlier words go the same way.

A room may hold 2,000 threads and 8,000 messages. The editor stops at a file's limits, but people may add at the same
moment, and that must not stop anyone. Beyond the room's limits the state is refused whole, as more than 5,000 components
are, and everyone keeps the last good diagram: leaving some out would let one person choose whose. A file made of such a
room holds the oldest.

What two people do at the same moment can leave a rest that neither would have. One resolves a comment while the other
deletes it: the name of who resolved it would stay in the document, with nothing on screen to remove it by. So once
everybody in the room has the same document, whoever may edit takes such rests out, in one step outside Undo. Several may
do it: they write the same. Somebody who may only view never writes. If everyone else left before that, it happens with
the next person who joins.

A conversation that hasn't arrived whole can look like such a rest: who resolved it is here, its messages aren't yet. A
room cut in two has the same document on each side without having everything. So resolving and deleting also note, in the
room's document only, the ids of the other messages the person could read then (the latest 50). Nothing is taken out
before each of those has been here.

One answers while the other deletes the last message: the answer stays where the conversation was. For that the room's
document keeps the component's id (or the place) of an emptied conversation, though not what it was called. The diagram,
and so every file made of it, doesn't have it.

**A reply never sorts above what it answers**: its time is at least a millisecond after the last message in the thread,
whatever the device's clock says.

**Who wrote it.** A name typed once, kept on this device, or the name used in the room. The file holds the name and
nothing else about the person. Anyone can type any name, and the app says so where it's asked for. "Your own" comments,
the ones that can be edited and deleted, are those written on this device: their ids are remembered here, not in the file.

**Who may write.** In a room, people who can only view it read comments and see nothing to write with. When a room doesn't
take a comment, the text stays where it was typed.

**Not sent yet.** What's typed is kept with the diagram until it's sent or discarded, as long as the page is open: through
clicks elsewhere, other diagrams, and an example becoming one's own copy. If its component is deleted meanwhile, it can
still be sent as a comment on the whole diagram. Should someone lose the right to edit a room while they type, the text
stays to be read, with Copy and Discard.

**Nothing to say.** A comment of only characters nobody sees is no comment, neither new, as an answer, nor as an edit. One
function decides (`whatIsSaid`), for the button, the shortcut and what's written.

**Undo.** Commenting, editing, resolving and deleting are undo steps, each on its own. In a room they aren't: see above.

## Which ways out carry comments

| Way out                                | Comments                                      | Why                                                                                                           |
| -------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Diagram file, saving, cloud, live room | Yes                                           | It's the diagram itself. The file can also be downloaded without, and saving to the cloud says they go along. |
| Share link, password link              | Yes, with a visible "Include comments" choice | Sending it for review is the point.                                                                           |
| Link made by an AI agent               | No                                            | Nobody saw the choice.                                                                                        |
| Embed, Interactive HTML                | No                                            | They're for an audience, often public.                                                                        |
| SVG, PNG                               | No                                            |                                                                                                               |
| History of AI changes, on the device   | No                                            | A deleted comment would stay in it.                                                                           |
| Version history, on the device         | No                                            | A deleted comment would live on in it, and restoring would undo answers.                                      |
| Compare two versions, its copied list  | No                                            | They're about the diagram, not in it, and the list is made to be pasted.                                      |
| Mermaid, draw.io                       | No                                            | Other apps would show or drop them unpredictably. The result says so.                                         |
| AI panel and agent tools               | No; the text isn't sent                       | Comments can be candid, and they're data an agent would read as instructions.                                 |

Read-only views leave them out rather than showing them: a visitor can't answer there, and nobody would expect to publish
them.

## Version history

A version is the diagram without its comments, however it was kept: by itself, saved by hand, or put aside as the page
closed. Changing only comments is no reason for one. A version due at that moment (after a break, say) is kept with the
next change of the diagram, so it isn't lost. Restoring leaves today's comments. Those on something the older version
doesn't have stay in the list, as when it's deleted, and Undo of the restore brings their marker back. A copy opened from
a version has none.

## Collapsed boundaries

A thread on something inside a collapsed boundary counts on its card, and one on a connection that's drawn together with
others counts on that line. The count opens the list of just those. A place on the canvas means nothing while boundaries
are collapsed, so comments on places have no marker then, and a new one is about the whole diagram.

## Left out

Merging two copies, mentions, notifications, read and unread, reactions, formatting, attachments, and
comments in embeds.
