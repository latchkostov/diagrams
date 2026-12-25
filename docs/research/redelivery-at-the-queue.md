# Redelivery at the queue

Roadmap item P4c. Builds on [queues in front of functions](queue-to-managed.md). Vendor pages read on 2026-12-25.

## What users get

1. A failed message goes back to its queue at the connection's normal speed and **waits there** until its delay is over
   (30 s for SQS). The queue shows how many wait: on its badge, in Live's details, in the inspector during a run and in
   what an agent reads. Slow motion and the message trace say that it waits, and for how long.
2. A function that retries in place, with no work time of its own, no longer keeps its failed messages forever.
3. Event Hubs and Kinesis follow what their readers really do with a record that keeps failing.
4. A gallery example that sends the same orders through five brokers, a few of which can never be processed.

## 1. Only the drawing changes

The engine sends a failed delivery back as a trip that ends after travel **plus** delay. That end is the instant the
queue may offer it again, and everything that counts hangs on it: the group's outstanding deliveries, the consumer's
room, the order of arrivals. It stays. What changes is what is drawn and counted for display: the dot lands after the
travel time, the trip leaves the connection, and the queue counts it as waiting until the trip ends.

So no planning revision is needed, and every saved diagram keeps its numbers. The proof is a comparison of the old and
the new engine on the same random designs, event by event ([results](#comparison)).

- The count is `redelivering` on a node's live state, absent when zero. It is **not** part of the backlog: expectations,
  lag, scalers and Checks keep their meaning, and a scaler really doesn't see these messages as visible.
- A step in a trace keeps the moment the message is back at its queue (`until`) and how long it waits there (`waitMs`).
- A reader that keeps a failed message and retries in place never sends it back, so nothing waits at the queue.

## 2. The stuck reader

`arrive()` finishes work without a duration at once for a component with admission limits. If that fails and the reader
retries in place, the message keeps its thread, but nothing puts it on the list of work in progress. The other two
places that finish work at once do. It is fixed for every revision: a message that nobody will ever look at again is no
behaviour a saved diagram can want. From `p4-w3` a delivery waits in the reader's queue first, so it wasn't affected.

## 3. Event Hubs and Kinesis (`p4-w4`)

What happens to a failing record depends on the reader:

| Reader                                       | What it does by default                                               |
| -------------------------------------------- | --------------------------------------------------------------------- |
| Azure Functions, Event Hubs trigger          | Moves on, whether the function failed or not: the event is lost       |
| Event Hubs processor client                  | Leaves it to the handler; without a retry of its own, it moves on     |
| Kinesis Client Library                       | Skips the batch that threw                                            |
| AWS Lambda reading Kinesis                   | Retries until the record expires, and holds the shard                 |
| AWS Lambda reading Kafka (MSK, self-managed) | The same; with an on-failure destination it gives up after 10 retries |

- Event Hubs and Kinesis get `skip` with one delivery. Today they share the lesson policy (three deliveries, back to the
  stream), which no reader of a log does.
- A Lambda function reading Kinesis or Kafka retries without end unless **Max deliveries** is set on the stream.
- Numbers of saved diagrams would change, so this is the revision `p4-w4`. An older diagram keeps what it has until its
  owner chooses **Use vendor delivery defaults…**, which is offered only while it would change something.

## 4. The example

The same orders go through SQS, Service Bus, RabbitMQ, Kafka and Pub/Sub, each with a worker of the same size. Orders
for a deleted item can never be packed: the archive every worker asks about them answers with an error each time.
Real failures by message, not by chance, are what tells the brokers apart.

## Comparison

The engine before this change against the one after it, on 400 random designs of the cost report's generator, 90 seconds
each. Half of them were varied further: redelivery delays of 5 ms to 30 s, retry back-off, failure rates up to 100%. Every
run also had random outages, pauses and scale changes, one checkpoint restored later, and a cap of 0 or 1,500 drawn dots.

| Compared                                                    |            |
| ----------------------------------------------------------- | ---------- |
| Engine events (kind, component, message, time)              | 30,652,135 |
| Redeliveries among them                                     | 4,353,470  |
| Designs in which messages waited at a queue                 | 195 of 400 |
| Most messages waiting at one queue                          | 2,400      |
| **Differences** in events, times, snapshots or random draws | **0**      |

A snapshot was compared every second, without what this change is about: the drawn dots, the dots on a connection
(`edges.active`) and the new `redelivering`. The fix in part 2 is included; none of the designs reached the case it mends.
Two thirds were compared again after the last change to the engine, with the same result.

**With deployments.** After deployments were merged, the comparison ran again against the engine with deployments and
without this change: 80 designs, 3.6 million events, 40 designs with 315 deployments of every strategy, some rolled back.
In 1,475 of the seconds compared, messages waited while a deployment was there. 0 differences.
`redeliveryDeploy.test.ts` keeps the cases that matter: a rolling update doesn't change how long a message waits;
messages whose wait ends while nothing runs queue up and aren't counted as failed again; and what a bad version failed
is packed by the old one after the rollback.

### Cost

A way back that nobody sees has no trip of its own: the step it lands in keeps a list. 1,000 messages a second for 5
seconds from SQS to a worker that always fails, so 5,000 wait 30 seconds. Production build, fastest of about 90 runs in
milliseconds, on a busy machine:

| Drawn dots | Step                 | Before this feature | With a second trip | Now  |
| ---------- | -------------------- | ------------------- | ------------------ | ---- |
| None       | 5 s until all wait   | 53.6                | 58.8               | 56.5 |
| None       | 30 s, all come again | 33.4                | 44.4               | 38.1 |
| 1,500      | 5 s until all wait   | 49.8                | 56.1               | 57.1 |
| 1,500      | 30 s, all come again | 28.1                | 42.6               | 40.2 |

With dots nearly every way back is drawn and needs its trip, so nothing is saved there. In return a frame no longer draws
thousands of dots that wait: 600 steps with a frame each took 40 to 200 ms before and take 2 to 5 ms now.

Checked against the capacity analysis (`capacityAgreement.test.ts`): in all 21 designs of queues in front of functions
and APIs, what it says waits for room never counts as waiting to retry, and what it says is refused does, by about
refusals per second times the delay. The cost report's use agrees with playback for logs read by Lambda as well
(`playback.heavy.test.ts`).

## Left out

- **Batches.** One bad record fails its whole batch in a real log reader. Here it's one record.
- **Back-off between Lambda's own retries.** The pages read give no figures.
- **Expiry.** A record isn't dropped when retention ends (a day or more), which no run reaches.
- **Order by key.** A blocked partition holds up what the reader hasn't started; a message isn't tied to a partition.
