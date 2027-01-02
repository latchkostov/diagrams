## Keys that run out

An idempotent component never forgets in playback. A real one keeps a key for minutes or a day, and a message that is replayed or
comes back later than that is done again. It needs a time on the setting, and something that can come that late.

## Refusing the second of two

A copy that comes while the first is at work waits for its answer. Some services refuse it instead (409 at Stripe), and
the caller tries later. That would be a second way next to **Idempotent**.

## The time a lookup takes

A copy takes the component's whole own time. Looking a key up is usually faster. A number would have to come from the person.

## Several consumers of one queue, and targets of a gateway

Once one consumer may have done another's work, nothing is shown. Real consumers of one kind share their keys in a database.
A group of components that share keys could be counted again.

## A goal about work done again

An expectation such as "no more than 0 charges done again" needs `repeated` as a metric. The example counts charges
instead. A metric that can become unknown in a run needs an answer first.

## An idempotent consumer as a pattern

The Patterns menu has no such pattern yet. The example "Charged twice, or once" shows it.

## An acknowledgement that gets lost

Brokers also deliver again what was done, when the acknowledgement is lost or comes too late. Playback never does that, so a
consumer's own work is never done twice by its broker, only what it calls.
