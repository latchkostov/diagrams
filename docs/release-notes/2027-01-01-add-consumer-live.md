## Add a consumer, and the run goes on

Nobody reads a topic, and messages pile up. Press **Add a consumer** in Live: the run no longer starts again. The new consumer
begins with what the topic kept, and you see whether it catches up.

- **In Free play**, this works for any component you add that reads from a topic or queue: the first reader, one more in
  the same group, or a group of its own.
- **Give it a name while it works.** That doesn't restart the run either.
- **Undo** takes the run back to the moment before the addition, with the messages that were waiting then. What you did by
  hand since is dropped. If you have changed a setting or an input since, the run starts again.
- **What still restarts the run:** every new component in a saved simulation or a shared run, and in Free play one that reads
  from no topic or queue. Live now says so. A new component with a cache restarts it too, and so does a connection you draw later.

The first consumer starts at the oldest message. Kafka's own default is the newest, so a real consumer does this only when
it is set to. A new group beside others gets what is published from then on.

How it works: [A component joins a run](../SIMULATION.md#a-component-joins-a-run).
