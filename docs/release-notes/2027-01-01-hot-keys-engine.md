## One key can fill one partition

"We added consumers and the lag still grows." Often one customer sends a large part of the messages, they all have the
same key, and a key's messages all go to one partition, which one reader reads. The simulation can now play that. This is
the first step: the setting works in files and for agents, and has no control in the app yet.

- `hotKeyShare` on a topic: the part of its messages, 0 to 1, that one key gets. At 0.4 with 6 partitions, the first
  partition gets 50% of the messages (the key's 40%, and its part of the others). Kafka, MSK, Confluent Cloud, Event Hubs,
  Kinesis and event stores, in diagrams on planning `p4-w3` or later.
- The one reader falls behind while the others have room. More readers help only until that partition has a reader of its
  own.
- Show capacity and the report say what that reader gets and what it can take. When the key alone is too much, they say that
  more partitions or replicas won't be enough: spread the key, or make the reader faster. Otherwise they name what can help.
- Show capacity, the one-click fix, the scaling planner and Monthly use count with it. They don't offer instances or
  partitions that wouldn't help. Inputs says under Partitions that the key's messages stay in one partition.
- When several consumer groups share a service's threads, Show capacity and Monthly use say from 80% on that it may not keep
  up, and give no number of replicas. An autoscaled service counts with the fewest instances it
  may run on.
- Diagrams that don't use it play exactly as before.
- Exported HTML files are a little smaller: they no longer carry the logos of file menus they don't have.

How it works: [A hot key](../SIMULATION.md#a-hot-key).
