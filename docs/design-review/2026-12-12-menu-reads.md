## Diagram reads while opening menus

The action registry builds the same rows in the same order. Built-in actions share a lazy
snapshot while deciding what to display. The registry drops the cache before returning the rows.
Commands still use the editor directly, so a relationship change skips a connection deleted
while the menu was open. Opening the menu again reevaluates the selection and available commands.

In the editor harness, a selection of three cards and a request connection previously required
eight full diagram reads per selection menu or palette build, seven per card or connection menu
and two for inspector actions. Each case now takes one. These counts measure document conversion
work. Rendering and the number of available menu items still depend on the diagram.
