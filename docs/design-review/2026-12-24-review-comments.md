## Review comments

How it works and why: [the plan](../research/review-comments.md). This is the UX review of the editor's side.

### Where it is

- **Nothing new until there's a comment.** The ways in are the right-click (**Comment**, or **Comment here** on empty
  canvas), **M** and Ctrl+K. The rail's **Comments** item appears with the first comment and goes with the last, with a
  count of open ones. It's blue, not the amber of Checks: a comment is not a warning.
- **M**, because C already colours by capacity. M comments on the one selected thing; with none or several selected, on
  the place under the pointer.
- **Menus stay within 12 rows**, the canvas's menu exactly: the next row there has to take another's place. The row reads "2 comments" when there are some to read.

### On the canvas

- A marker is a small bubble on the top corner of its thing, above the middle of a connection, or at its place. It keeps
  its size at every zoom, and shows a number from two threads on. Markers that would cover each other become one with their
  sum; opening that one lists just those threads.
- Resolved threads have no marker. A new comment that was typed and not sent has a dashed one, because otherwise nobody
  would find it again.
- Markers show while editing only: not in Live, presenting, read-only views or any picture.

### A conversation

- Opens beside its thing: right, else left, below or above, never outside the canvas and never over the open list. It
  follows when the canvas moves. On a phone it's a sheet at the
  top, since the keyboard takes the bottom, and the canvas moves so that the thing is visible below it.
- A click elsewhere closes it and keeps every word. Esc gives the keyboard back to what opened it.
- Ctrl+Enter sends; Enter is a new line.
- Edit and Delete are on your own comments only. Delete and Resolve act at once, with Undo in the message.
- With several threads on one thing, each has its own Resolve and Reply, and the text box opens on Reply.
- The name is asked for with the first comment, required, with the sentence that anyone can type any name. In a room it's
  the name used there.

### Ctrl+K

- Typing `>` lists the actions, and stopped at 60. The app had exactly 60, so the comment actions pushed **Add shape…**
  out. That list now shows every action; the long lists of stencils and diagrams keep the limit.

### Honest about where comments go

- The list says it under the comments, with **Download file without comments** right there.
- Share link and Link with password have a checkbox, on by default. Share…'s list offers the file both ways. Embed and
  Interactive HTML say that comments aren't included. After a download the message says which it was.
- All of these show only for a diagram that has comments.

### Checked

Light and dark, 1280×720 and a 390 px phone, right to left (Arabic), long text (`en-XA`), 15% zoom, keyboard only, axe on the markers, the conversation and the list.
