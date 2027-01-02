## Compare how they run: follow-ups

Left out of the [first version](../research/compare-runs.md).

- **Open one of the runs in Live**, to see where the messages were lost.
- **The outages of What breaks first?** on both versions, next to the traffic alone.
- **One component or one message type**, and charts over time.
- **Response times of only the calls that succeeded.** The engine's recorder takes all calls, so a time has a verdict only when all of
  its source's calls got through.
- **Monthly use for spikes and batches**, and expectations about caches and threads. Neither is compared today.
- **The arrow of a choice in right-to-left languages** sits too close to the edge (`.ix-input`, everywhere).
- **The newer version's rate in Free play**, as a choice. Today it's always the older one's; Swap gives the other.
- **Simulations with parts that one version doesn't have.** They aren't offered today, with the reason.
- **More messages in a short simulation.** With 100 messages, a real difference often reads Couldn't tell.
- **Swapping versions whose parts were matched by name** can turn a verdict into Couldn't tell or back, because the newer version's
  names decide the luck of both.
- **How many messages arrived or were lost in all.** The engine counts requests at their source and deliveries at each component, but
  not what became of a message that fans out, is delivered again or is set aside. It would have to, before a table can say it.
- **Requests when a dot stands for several messages**, or when a source sends a part of its messages elsewhere. The engine would have to
  count the requests of a source that succeeded, apart from what it `processed`.
- **All sources and components**, on demand. Today the table has those that differ most.
- **Agents.** A tool could return the same table.
- **Translate the new messages** (`compareRuns`, `compare.runs*`). They show in English until then.
