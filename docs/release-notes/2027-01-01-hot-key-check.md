## Checks find a hot key

- New check, **Hot key**: a topic that can't keep up at the diagram's own rates, and would with its messages spread evenly
  over its partitions. It says what the topic gets and handles, what it would handle spread evenly, and what the reader of
  the busiest partition gets and can take. For that topic it replaces "can't keep up".
- It says that more partitions or replicas won't be enough only when the key alone is more than one reader can take.
  Otherwise it names what can help. There's no one-click fix.
- Agents get it from `check_diagram` as `hot-partition`.

How it works: [A hot key](../SIMULATION.md#a-hot-key).
