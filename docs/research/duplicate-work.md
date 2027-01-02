# The same work, done twice

Proposal 5 of [the next round](next-round-2027-2.md). Read in the code on 2027-01-02.

## What the proposal gets wrong

- **Counting `(node, rootId)` would be wrong.** Copies of one message share its root, so an order that notifies somebody
  over two connections would count as a duplicate. The way a message came has to be part of it.
- **A failed delivery is no duplicate at its consumer.** Playback never delivers a message again that its consumer finished.
  A redelivery does things twice one step further: a worker calls Payments, its next call fails, the message comes back,
  and Payments is called again.
- `retry.idempotent` is only read by checks, as it says. It is a statement about a call. What is missing is a component
  that recognises a copy.

## What counts

A component does **the same work again** when it finishes a message that it finished before, and both came the same way: from
the same message of a source, over the same connections, as the same copy.

| Case                                                                         | Counted?                                                         |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| A caller gives up, tries again, and both tries finish                        | Yes, once, whichever finishes last. Three tries: twice           |
| A message is delivered again after its consumer had already called something | Yes, at what was called, if it finished the first time too       |
| A caller that did its work twice publishes twice                             | Yes, at each reader that finishes both                           |
| The first try was refused, lost or failed                                    | No: it didn't finish. What it had finished further on does count |
| An order that notifies the same component over two connections               | No: two ways                                                     |
| A message that goes round in a circle                                        | No: each round is a longer way                                   |
| A dead-lettered message that somebody reads from there                       | No: another way                                                  |

Services, functions, outside APIs, databases and files are counted. Sources, gateways, brokers, caches and end points aren't: they pass things on. What a
cache fetches for itself isn't counted either, at its origin or behind it. A repeated read counts like a repeated payment: playback
doesn't know which of the two does harm, so nothing says that it does.

## How a real one recognises a copy, and what we play

Real services keep a key for each request for a while, often with the answer: [a day or more at
Stripe](https://docs.stripe.com/api/idempotent_requests), five minutes in an SQS FIFO queue. A copy after that is new work. Here a key is kept for
**as long as a copy can still come**, so none comes too late. The note under the setting says that a real key runs out.

A component with **Idempotent** on:

- **Still gets the copy.** It waits in line, takes a thread and the component's own time, and can fail. Looking a key up is usually faster,
  but the diagram doesn't say how fast, and we don't invent a number.
- **Does nothing more with it.** It calls nobody, publishes nothing, and answers as the first one did.
- **Two at the same time:** once a copy has had its own time and the first is still waiting for others, the copy waits for it, without a thread, and gets
  the same answer, also when that is a failure. Some real services refuse the second one instead (Stripe: 409).
- **A first try that failed leaves no key.** The next one does the work. So an idempotent _worker_ doesn't stop a second payment when it calls
  Payments and then fails. Payments has to be idempotent. That is true of real ones, and the example is built that way.

## How it's counted without following every message

Live's engine keeps no number for each message, and needn't. What can come again is always sent by something that is still there:
the caller's request, or the message at its broker. Each message carries a small note (who finished it, and how much of it), and what it sends gets notes that hang under its own, one for each
connection. A second try finds the first one's note. When nothing can send it again, nobody holds the note and it's gone. There is no list, so a
long run remembers nothing that is over. It uses no random numbers.

**One dot for many messages.** A whole dot is done again as a whole, and counts for all its messages. When a dot was cut
in parts, which of its messages came again can't always be known. The same goes for a message that one consumer of a queue
started and another one finished, and for a gateway that sends the second try to another target. Such a component then **shows no number
at all** for the rest of the run, instead of one that is too low. An idempotent one does such work again.

## What is left out

Keys that run out, the time a lookup takes, keys shared by several components, refusing the second of two, deliveries repeated although they
were acknowledged, expectations about duplicates, and the effect on Expected and Monthly use: both count a copy as full work. Monthly use says so.

## Where it shows, and what it may cost

- **Live:** a label under the component, "12 done again" or "12 copies skipped", and a line on its card.
- **Properties:** one switch, **Idempotent**, in Simulation. No new panel.
- **Checks:** "Retries may repeat a side effect" isn't said of calls straight into an idempotent component.
- **One example:** the same slow bank behind two payment services, one of them idempotent.
- A new revision, `p4-w6`. Older ones count nothing and ignore the switch, so their numbers stay the same.

Measured, gzip: 0.9 kB more in Live, of 1.5 kB that was free, and 0.1 kB more in Canvas, of 0.9 kB.
