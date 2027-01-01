## A hot key in Properties and Live

The plan, with its reasons, is in [the research note](../research/hot-keys.md).

- **One number, folded away.** **Hot key** is a closed part of a topic's Simulation, and says "Spread evenly" until somebody
  types a share. It's only on brokers where a message's key picks its partition. Nothing was added to the bars, the menus or
  the topic's badge.
- **The note is about the setting, not the run.** "With 6 partitions, partition 1 gets about 50% of the messages: all of the
  key's, and its part of the others." 40% for the key and 50% for the partition would look like a mistake without it.
- **Live says what is counted, and no more.** "Partition 1: 93 waiting. The other 5: 1." No cause and no advice: both depend on
  things this line doesn't look at.
- **Same words everywhere.** Properties, Compare and the report all say "Messages with the hot key". Kinesis has shards.

### UX review

Tried at 1440×900, light and dark, in Properties, on the card (pointed at and pinned) and in the example.

- The card said "Max lag 32" above "Partition 1: 32 waiting. The other 5: 1." The line was read a moment later than the lag.
  Both are now read at the same moment, and a browser test adds them up.
- "The number is only a name" meant nothing to a beginner. The note now says "In a real topic it may be another one."
- With one partition, "partition 1 gets 100%, its part of the others" was true and useless. It now says that the one
  partition gets every message, whatever the key.
- A component's subtitle in the example was cut off. It's shorter now.

After an independent review:

- Every topic with a key was counted eight times a second, also when nothing showed the numbers. Only what a card or Properties
  shows is counted now. Opened while it plays, a card gets the line with the next numbers, an eighth of a second later.
- A longer group name cut the line off. It now goes on to a second line, and the name keeps its own direction.
- At 100% the note spoke of "its part of the others". It now says that partition 1 gets every message.
- A card that was open when the key was set didn't get the line. It does now.

### Left as it is

- While the field has focus, 2 stays in it and 5% is saved, as other number fields do with their limits. The field shows 5
  when you leave it.
- The card has room for two lines under its numbers. When two other things are wrong with the topic, the partition isn't
  among them; it's still under **Readers** in Properties.

### Not done

See [the follow-ups](../backlog/2027-01-01-hot-keys-in-live-followups.md).
