## Focusing large boundaries

Focusing a boundary now uses the canvas’s existing list of children. This avoids copying
long lists of sibling cards as the focus view opens. The canvas also skips a redundant
scan of boundary membership when it updates labels and connections.
