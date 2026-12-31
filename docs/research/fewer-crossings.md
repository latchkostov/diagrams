# Fewer crossings

Planned 25 December 2026, finished 31 December 2026. A person follows a line through a picture; a crossing is the first
thing they stumble over, and arrows that crowd into one side of a card come second. This makes lines cross less often when
boundaries are collapsed, and in the layouts the app makes itself: Auto-layout, Tidy up, imports, and what agents place.

## What people get

- **Collapse a boundary** or **Collapse all**: lines to and from the cards leave and enter on the sides where they
  cross least.
- **Auto-layout, Tidy up, imports and agents' diagrams**: components stand in the order that makes the fewest lines cross.
- Nothing else. No setting, nothing new on screen, and nothing in the file.

## What doesn't change

- A drawing as someone made it. Sides and bends they chose stay, nothing moves by itself, and an old file opens as it was.
- The router, and how lines share a side: every saved picture depends on them.
- The same input gives the same picture on every machine: work is counted, never timed.
- The downloadable skill's `layout.mjs`: the router that judges a layout doesn't fit in its download.

## How a layout is chosen

`src/editor/fewestCrossings.ts` gets a few finished layouts. The first is the one the app made before.

1. **The others:** three searched orders of the components within each column (`layerOrder.ts`), and the same with every
   boundary laid out by itself (`nestedLayout.ts`), where a layout may do that. Above 64 lines, one order instead of three.
2. **Straight lines** from card to card, which take no time, say which are worth a look.
3. **The router has the last word.** The first and the most promising are routed as the canvas routes them, 400 lines in all
   and always at least one other.

What counts is one number: every crossing, every line on another line or through a card, and every component a boundary is
wrongly drawn around costs as much as 1,500 px of line, plus the length of all lines. Another layout is taken only when its
number is lower, its crossings and overlaps together aren't more, and it covers no more cards or names. So **no layout is
worse than the one it replaces** by this number. `fewestCrossings.test.ts` holds that for the examples and made-up diagrams.

Above 150 lines the first layout stands without a look: routing 270 lines twice takes 2 seconds.

Straight lines alone decided for diagrams with more than 32 lines at first. They were wrong about hybrid-enterprise-network
(16 crossings became 19) and cell-based-bookings. Both now keep the layout they had.

## How sides are chosen

`src/canvas/summary/sides.ts` tries other sides for the lines at a card, by plain elbows first. The router then draws the
best, and a side is kept only when there are fewer crossings and nothing new on top of anything. Above 70 lines the
router's own sides stay.

## Numbers

Crossings, before → after, as the canvas routes them with estimated card sizes. "Worse overall" is by the number above.

| Diagrams                     |   Auto-layout |       Tidy up | Agents in the app |  Collapse all |
| ---------------------------- | ------------: | ------------: | ----------------: | ------------: |
| 46 examples                  |     667 → 591 |     669 → 596 |         988 → 857 |       59 → 35 |
| 10 components (6 made up)    |       56 → 33 |       56 → 40 |           60 → 37 |         0 → 0 |
| 25 components (6)            |     361 → 269 |     361 → 234 |         728 → 387 |       60 → 19 |
| 50 components (6)            |   1,189 → 886 |   1,189 → 829 |     1,563 → 1,227 |     412 → 301 |
| 100 components (6)           | 4,422 → 4,074 | 4,437 → 3,287 |             3,528 | 1,792 → 1,658 |
| 200 and 300 components (4)   |        16,428 |        16,375 |             9,342 |         6,581 |
| Worse overall                |             0 |             0 |                 0 |               |
| Slowest example              |        0.21 s |        0.14 s |            0.15 s |        0.01 s |
| Slowest, up to 25 components |        0.12 s |        0.16 s |            0.10 s |        0.01 s |
| Slowest, 50 components       |        0.21 s |        0.12 s |            0.13 s |        0.01 s |
| Slowest, 100 components      |        0.47 s |        0.51 s |            0.78 s |        0.03 s |

One boundary at a time (120 in the examples): 5,413 → 5,252. Imports: Mermaid 949 → 928, infrastructure files 695 → 663,
traces 3,861 → 3,361. Times are the best of three on a Mac shared
with other work (load 20 on 10 cores); one boundary in an example took up to 0.05 s. Imports weren't timed.

Some have more crossings and are still better overall, as lines that lay on each other now cross:

| Diagram                                 | Crossings | Lines on lines or cards, and strangers in a boundary |
| --------------------------------------- | --------: | ---------------------------------------------------- |
| delivery-dispatch, Auto-layout          |   73 → 76 | 99 → 0                                               |
| notification-fanout, Auto-layout        |     5 → 6 | 4 → 0                                                |
| event-driven-data-platform, agents      |     8 → 9 | shorter lines, and one overlap less                  |
| two made-up diagrams and one trace file |  +1 to +9 | fewer in all three                                   |

Run it again with `src/test/crossings/report.test.ts`; its first lines say how.
