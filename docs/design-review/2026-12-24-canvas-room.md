## Canvas room: what arrives later, and what someone sees of it

- **Nothing on screen moved.** First paint, selection, dragging, panning, the context menu and every key work from the
  first download, as before.
- **Tidy up and Auto-layout** load when the canvas is idle (1.5 s after it opens, 2 s later at most), about 2 kB. Pressed
  before that they wait as Auto-layout already does for the cards' sizes: Undo is enabled and cancels the wait, an edit
  cancels it too, and the layout is one undo step. No spinner: the wait is a small download, and a command that shows its
  result by moving cards needs no second sign.
- **A failed download** is silent while nobody waits for it. Someone who pressed the command gets the usual message with
  **Retry**, which lays out the canvas as it is then. A canvas that was closed says nothing.
- **Leaving editing ends it.** Live, presenting, read-only or another diagram cancels a waiting layout and takes a Retry
  message back, so nothing moves in a mode without editing. Asking for a layout again takes the message back too.
- **Checks** first run 1.2 s after opening, as before, and fetch the code that starts them then. With the Checks card open
  the card says it is checking until the result is here; a failed download offers **Retry**. Closing the card or
  leaving editing takes the message back; opening the card tries again.
- **Component names** show in the chosen language from the first paint, as before.
