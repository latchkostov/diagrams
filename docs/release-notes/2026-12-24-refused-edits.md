## Edits a route table refuses

Some edits would take away a connection that a gateway's route table sends requests to, such as changing a service into
a ConfigMap. The app refuses them and offers "Remove from route table". Two things went wrong around that:

- **Work done before clicking the button was lost.** If you renamed a card or added one and then clicked "Remove from
  route table", those changes disappeared. Now the refused edit is made on the diagram as it is when you click, and
  everything else stays. Undo takes back just that edit and the route table's change, together.
- **A refused card could leave a connection to nothing.** This could happen in a shared room, when someone else removed
  a connection that a route table still used. "Traffic into ..." in the Capacity panel then said it had added a source,
  but only a connection from nowhere appeared. Now nothing is added until you repair the table, and then the
  source comes with its name and its connection.

If the same thing has changed in the meantime, for example you renamed a card that the button would delete, the button
changes nothing and says "The diagram has changed since, so that edit wasn't made. Try it again." It never deletes a
card or connection that is new or changed since then.

The message now tells you everything the button would change. It names the saved simulations whose route tables would
change too, and says when a table's Default would become Reject 404. If one of those tables has changed by the
time you click, it asks you again first.
