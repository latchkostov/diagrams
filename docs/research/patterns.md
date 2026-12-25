# Patterns: insert a small, working piece of architecture

Status: built, 2026-12-25.

## What a person gets

Someone draws "Checkout → Billing" and knows events get lost when the broker is down. Today they have to know which
five parts an outbox needs, how to connect them and which settings make it hold. A **pattern** is that piece,
ready-made: three to eight connected parts, with settings that already behave right in Live. They find it by name or by
problem ("lost messages"), add it with one click, and it joins what they drew.

## The patterns

| Pattern                                | What Live shows, and the play test measures                                                        | Primary source                  |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------- |
| Queue in front of a slow service       | A spike of traffic waits in the queue; the provider never gets more than it can do                 | Azure Architecture Center       |
| Queue with dead letters and a way back | While the mail provider is down, messages are set aside after 3 tries, then replayed; all are sent | Enterprise Integration Patterns |
| Transactional outbox                   | The broker is down for 20 s; orders go on, and every event still arrives                           | microservices.io                |
| Publish-subscribe, a queue each        | One subscriber stops; the other notices nothing, and the first catches up                          | Enterprise Integration Patterns |
| Saga with a way to undo                | Every paid order is shipped or refunded, never neither                                             | Garcia-Molina and Salem, 1987   |
| Cache-aside                            | Fewer than one read in five gets to the database                                                   | Azure Architecture Center       |
| Circuit breaker with a fallback        | Reviews are down; every page still opens, without them                                             | Fowler                          |
| Rate limiter                           | Four times the traffic: the API gets what it can do, and its response time holds                   | Azure Architecture Center       |
| Workers that scale with the queue      | One copy, half busy; at eight times the traffic more are added, the queue empties, and one is left | Enterprise Integration Patterns |
| Separate read model (CQRS)             | The view's builder stops; reading goes on, and the view catches up                                 | Fowler                          |
| Strangler                              | One request in ten goes to the new service, the rest to the old one                                | Fowler                          |
| Failover behind a load balancer        | One of two servers goes down; at most the requests it was working on fail                          | Google SRE book                 |

Each has a plain sentence on what it's for, one on what it costs, one thing to try in Live, and its source.

Left out, because the simulation can't show their point honestly:

- **Claim check.** Message size isn't enforced: a big message goes through a queue like a small one.
- **Idempotent consumer.** Messages have no identity, so a duplicate can't be recognised.
- **Bulkhead.** A caller has one pool of threads, not one per dependency.

## Decisions

- **Every pattern brings a caller, and most a destination**, both made up ("Shoppers", "Billing"). So it runs by
  itself in an empty diagram, and joining is one rule: _yours takes the part it can play, and only what's missing is
  added_. See "Joining" below.
- **No dialog.** The drawer and Ctrl+K say beforehand what a click will do with what's selected; the message afterwards
  says what it did, with **Undo**. The wrong choice costs one key.
- **Where**: a section of its own in the stencil drawer, closed by default, and Ctrl+K ("Add pattern"). Both do what
  they do for a stencil, so there's nothing new to learn: click, drag, or Enter. Not on the empty canvas (its card has
  its one main action) nor in the right-click menu, which is at its limit of 12 rows; select first, then Ctrl+K.
- **Search** finds a name, another name for it ("DLQ") and the problem ("lost messages", "slow dependency"). A
  stencil's exact name always finds the stencil first ("Rate Limiter").
- **The preview** is the thumbnail renderer of Your diagrams, fed with the pattern itself, so it can't go stale.
- **A pattern is placed whole**: clear of every component, connection label and boundary; in the diagram's direction. Next to a component inside a
  boundary it goes inside when there's room, or when the boundary can grow without touching anything; else outside every
  boundary, never half in. Nothing that was there moves.
- **Generic stencils.** Picking the vendor's queue from the rest of the diagram isn't predictable (one Azure Functions
  app beside a Kafka topic?), and vendor stencils have delivery rules of their own, which would change what the
  pattern shows. **Change stencil** on a part does it, one at a time.
- **Names stay English in the file**, like every name the app writes. Names in the drawer are translated.
- **Agents** get one operation of `edit_diagram`, `add_pattern` (by itself, `from` a node, or on the connection `from` → `to`).
  Its schema lists the patterns, so there's no second search. It joins by the same rule, and answers which component took
  which part.

## Joining

Four patterns are about something your own service does: it calls with a circuit breaker, it reads the cache first, it
writes the event with the order. Put after that service, they'd show a made-up one doing it. So a pattern can name the
part that is yours (`host`), and which connections of yours can stand for a part of it.

| Pattern         | Your part         | On your connection A → B                                                           |
| --------------- | ----------------- | ---------------------------------------------------------------------------------- |
| Circuit breaker | the product page  | Nothing is drawn. A stops calling B while it's down, and goes on without it        |
| Cache-aside     | the catalog       | B is the database: only the cache and its connection are added, beside it          |
| Outbox          | the order service | To another service: database, outbox, relay and topic go between, B gets the event |
|                 |                   | To its database, or to a topic or queue: that one is used, and the rest is added   |
| CQRS            | the order service | B is the database: the view, its builder and what feeds it are added               |

- **A component selected** that can play the part takes it, and no caller is made up. Any other kind takes the caller's
  place, as in the other eight patterns.
- **A connection selected.** In the other eight, A takes the caller's place and B the destination's.
- **What doesn't fit isn't joined.** A cache can't be the database; a call that waits for an answer isn't cut into
  messages; dependencies, dead-letter routes and deny rules aren't a flow. The pattern is then added in a free place, and
  both the hint and the message say so. A connection that has the breaker already is left alone, and that is said too.
- **Nothing you set on a connection is lost or changed.** When a connection is cut in two, each setting goes where it
  still means the same: what the sender says stays with whoever sends, what the receiver says (its consumer group, its
  endpoint, its priority) with the last connection into B. A setting that has no meaning there at the moment stays on your
  connection. Only settings you haven't made are added. Points drawn by hand on a line that's cut are the one thing
  that goes.
- **The breaker doesn't bring the sample's timeout of 500 ms.** It would cut off a service that has always been slower than that.

## File format

Nothing new. A pattern becomes ordinary components and connections; the file doesn't remember it was one. Each
pattern says the oldest simulation model that plays it as promised (`since`, from `p1` to `p4`), and is played on that one and
on the newest. A diagram on an older one is asked to update first, because updating can change what its own simulation shows.

## Edge cases

- Empty diagram, crowded diagram, top-to-bottom diagram, a selected boundary, several selected (added by itself).
- A read-only or presenting canvas: not offered, in Ctrl+K neither (stencils, shapes and layout likewise). A pattern still
  downloading when its canvas closes, or is presented, is dropped. Shared room: ids come from the room's allocator, one step, own Undo.
- Component that can't be a caller (a note, a zone, a shape): the pattern is added by itself.
- Undo returns the file byte for byte.

## Sizes

The canvas gets one general method on the editor and a drop case, at most 500 B. The data, the joining, the drawer's
section and its words load when the section opens, a search matches or a pattern is added.

## Tests

- Each pattern: valid, clean in Checks, no overlaps in either direction, and its point played and measured.
- Joined to a person's own services: the point is played and measured again, with their settings.
- A connection with every setting there is, for every pattern: each one is still there, and means the same.
- Random diagrams: no overlap, nothing that was there changes, Undo gives the same bytes.
- Browser: add from the drawer, from Ctrl+K after a component, drop on a connection, by touch, Undo.
