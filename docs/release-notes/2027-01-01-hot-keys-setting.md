## See one key fill a partition

- **Hot key** in the Simulation settings of a Kafka-like topic: type which part of the messages one key gets, such as 40%.
  Folded, it says "Spread evenly" or "One key gets 40%". Below the field it says what partition 1 then gets.
  It's for Kafka, MSK, Confluent Cloud, Event Hubs, Kinesis and event stores, in diagrams on planning `p4-w3` or later.
- In Live, point at the topic: "Partition 1: 1,191 waiting. The other 5: 0." The same line is under **Readers** in
  Properties. With several consumer groups it's about the one with the most waiting.
- Slow motion says in which partition a message still waits, and how many wait there.
- New example, **One big shop, and packing falls behind**: 3 readers, then 6, then 12, and the same orders spread evenly.
- The review report lists the setting, and agents get it from `describe_diagram`.

How it works: [A hot key](../SIMULATION.md#a-hot-key).
