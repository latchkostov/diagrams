## The same work, done twice

"We charged the customer twice." A caller gives up after a second and tries again, but the first try went on. Now Live counts
that, and you can see what an idempotent component changes.

- In Live, "12 done again" stands under a service, function or database that finished the same message more than once, and its
  card says so too. An order that notifies the same service over two connections doesn't count. Live doesn't say that a repeat did
  harm: reading twice counts like paying twice.
- **Idempotent** in the Simulation settings of a service, function or database. It recognises a message that it finished, gives
  the same answer and does nothing more. Live then says "12 copies skipped".
- A copy still takes a thread, and its time. When the first one is still at work, the copy waits for the same answer.
- Put it on the component whose work must not happen twice. A worker that calls Payments and then fails calls Payments again,
  idempotent or not.
- The check "Retries may repeat a side effect" no longer names calls to an idempotent component. Its answer "It's idempotent"
  now switches the component to it, so Live agrees.
- Where nobody can know, Live says nothing: after another consumer of a queue took over, or when a large dot was cut in parts.
- New example, **Charged twice, or once**: the same slow bank, 84 charges for 60 orders at the top and 60 at the bottom.
- This is for planning `p4-w6`, which new diagrams use. Saved diagrams and shared runs play as before. Switching it on moves a
  diagram there, and one undo takes both back. In a diagram from before `p4-w5`, Expected then also counts the time that stores and
  gateways take. The switch says so first.

What counts, and what we left out: [The same work, done twice](../research/duplicate-work.md). How it works:
[The same work, done again](../SIMULATION.md#the-same-work-done-again).
