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
   boundary laid out by itself (`nestedLayout.ts`), where a layout may do that. Those come in four shapes: plain, with
   boundaries turned to read across the flow where that makes them at least 30 % shorter, with a row that is too long broken
   in two, and both. Above 64 lines, one order instead of three.
2. **Straight lines** from card to card, which take no time, say which are worth a look. Those that cross more often than
   the first even so go last.
3. **The router has the last word.** The first and the most promising are routed as the canvas routes them, 400 lines in all
   and always at least one other. Orders and shapes that come out the same are routed once.

What counts is one number, the length of all lines plus 1,500 px for each of these:

- a crossing, a line on another line, or a line through a card,
- a component that stands in a boundary it isn't part of,
- a name that can't be read when all of it is on a laptop's screen (next section).

Another layout is taken only when its number is lower, its crossings and overlaps together aren't more, and it covers no
more cards or names. So **no layout is worse than the one it replaces** by this number. `fewestCrossings.test.ts` holds that
for the examples and made-up diagrams.

A line whose bends stay counts with them. Those of a line whose end moves are removed, so it counts as the router draws it.

Above 150 lines, or 150 components, notes and shapes, the first layout stands without a look: routing 270 lines twice takes
2 seconds, and so does comparing layouts of 1,000 components with 64 lines.

### Auto-layout twice

The first layout keeps the order that components have on the canvas, so after an Auto-layout it could be another one than
before, and then something worse was taken: Payments ledger went from no component in a wrong boundary back to 103. So
Auto-layout first looks whether the canvas shows a layout of its own (`laidOut` in `layouts.ts`): it lays the diagram out
again with each column in the order it has, and nothing may move, but all of it together. That layout is then the first, the
one to beat. A layout it wouldn't know again is never taken.

- Pressing it again never gives a worse number than what's on the canvas. Of 246 diagrams (the examples and 200 made up),
  in both directions, all are recognised and none gets worse; 6 of the first 58 did before.
- In plain columns a line may point against the flow only where it closes a loop, and only the lines that the command itself
  can leave out there. A chain drawn from right to left is no layout, however even its columns are.
- Places are whole pixels, as in the file, so the second time no card moves a fraction and drops the bends of its lines.
- Above 150 lines or components nothing is compared, so there the second time is as it always was.
- Any other drawing is laid out, even one with a better number: 28 of 58 have one, and there the command would do nothing.

Straight lines alone decided for diagrams with more than 32 lines at first. They were wrong about hybrid-enterprise-network
(16 crossings became 19) and cell-based-bookings. Both now keep the layout they had.

## When a layout is too big

The canvas is always taken to be 1440 x 800, less the room Zoom to fit leaves. It is never the reader's own window, so
everybody gets the same picture.

Below 60 % the overview draws each component as a chip with its name (`src/canvas/chipLayout.ts`). A chip's letters don't
shrink with the zoom, so it needs the room between cards. We ran that code over 110 layouts:

| Zoom                            | 45 % | 40 % | 35 % | 30 % | 25 % | 20 % | 15 % |
| ------------------------------- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Names shortened, per 100 cards  |    0 |  0.1 |  5.5 |   32 |   61 |   78 |   82 |
| Names on another, per 100 cards |    0 |    0 |  0.7 |    8 |   11 |   40 |  145 |
| What the number counts          |    0 |    0 |   14 |   33 |   60 |  100 |  167 |

So 40 % is where it starts: two columns are 360 px apart, which leaves a chip 100 px for its name there, or 16 letters. Below
that every component counts for `0.4 / zoom − 1` unread names. Above it, size costs nothing. The letters were estimated at
0.57 of their size; in the app itself the chips came out the same or better.

## How sides are chosen

`src/canvas/summary/sides.ts` tries other sides for the lines at a card, by plain elbows first. The router then draws the
best, and a side is kept only when there are fewer crossings and nothing new on top of anything. Above 70 lines the
router's own sides stay.

## Numbers

Crossings, before → after, as the canvas routes them with estimated card sizes. "Worse overall" is by the number above.

| Diagrams                     |   Auto-layout |       Tidy up | Agents in the app |  Collapse all |
| ---------------------------- | ------------: | ------------: | ----------------: | ------------: |
| 46 examples                  |     667 → 591 |     669 → 596 |         988 → 813 |       59 → 35 |
| 10 components (6 made up)    |       56 → 32 |       56 → 40 |           60 → 35 |         0 → 0 |
| 25 components (6)            |     361 → 272 |     361 → 234 |         728 → 394 |       60 → 19 |
| 50 components (6)            |   1,189 → 885 |   1,189 → 829 |     1,563 → 1,202 |     412 → 301 |
| 100 components (6)           | 4,422 → 4,095 | 4,437 → 3,287 |     3,528 → 3,346 | 1,792 → 1,658 |
| 200 and 300 components (4)   |        16,428 |        16,375 |             9,342 |         6,581 |
| Worse overall                |             0 |             0 |                 0 |               |
| Slowest example              |        0.14 s |        0.06 s |            0.16 s |        0.01 s |
| Slowest, up to 25 components |        0.07 s |        0.04 s |            0.10 s |        0.01 s |
| Slowest, 50 components       |        0.12 s |        0.06 s |            0.18 s |        0.01 s |
| Slowest, 100 components      |        0.19 s |        0.17 s |            0.49 s |        0.01 s |
| 150 components, 64 lines     |        0.34 s |        0.17 s |            0.71 s |               |

One boundary at a time (120 in the examples): 5,413 → 5,252. Imports: Mermaid 949 → 928, infrastructure files 695 → 663,
traces 3,861 → 3,361. Components in a wrong boundary, over the examples: 925 → 427 after Auto-layout, 921 → 892 after Tidy
up, which keeps the room a drawing has. Times are the best of three on a Mac shared with other work. Imports weren't timed.

The zoom at which it all fits, for every example that Auto-layout changes by more than a tenth or that fits below 40 %,
measured in the app at 1440 x 800:

| Example                       |     Fits at | Crossings | In a wrong boundary | Names shortened | Names on another |
| ----------------------------- | ----------: | --------: | ------------------: | --------------: | ---------------: |
| recommendations-feature-store | 40 % → 25 % | 190 → 192 |             107 → 0 |          0 → 21 |                0 |
| delivery-dispatch             | 38 % → 29 % |   73 → 69 |              96 → 0 |           0 → 2 |                0 |
| payments-ledger               | 31 % → 26 % |   39 → 38 |             123 → 0 |         15 → 14 |                0 |
| cqrs-event-sourcing           | 56 % → 46 % |     2 → 1 |               5 → 0 |               0 |                0 |
| notification-fanout           | 57 % → 49 % |     5 → 6 |               3 → 0 |               0 |                0 |
| contoso-dmz                   | 69 % → 59 % |         0 |               1 → 0 |               0 |                0 |
| aws-serverless-orders         | 41 % → 37 % |    16 → 3 |              18 → 0 |               0 |                0 |
| observability-pipeline        |        34 % |   42 → 19 |              59 → 0 |               0 |                0 |
| black-friday-commerce         |        25 % |  101 → 85 |           121 → 119 |         38 → 36 |            0 → 1 |
| ev-charging-network           |        34 % |   31 → 22 |           133 → 118 |               1 |                0 |
| event-driven-data-platform    |        34 % |     7 → 0 |                   8 |               0 |                2 |
| video-on-demand-pipeline      | 29 % → 31 % |   44 → 42 |              62 → 0 |          11 → 3 |                0 |
| azure-service-bus-integration | 40 % → 44 % |         1 |                   0 |               0 |                0 |
| gcp-streaming-analytics       | 64 % → 84 % |     2 → 1 |               1 → 0 |               0 |                0 |
| webhook-ingestion             | 55 % → 80 % |     4 → 2 |               3 → 0 |               0 |                0 |

Diagrams that agents place whole gain most: Payments ledger fitted at 9 % and fits at 25 %, Black Friday commerce at 5 % and
at 25 %.

Some have more crossings and are still better overall:

| Diagram                                    | Crossings | What got better                                            |
| ------------------------------------------ | --------: | ---------------------------------------------------------- |
| recommendations-feature-store, Auto-layout | 190 → 192 | 107 components in a wrong boundary → 0                     |
| notification-fanout, Auto-layout           |     5 → 6 | an overlap less, and 3 in a wrong boundary → 0             |
| event-driven-data-platform, agents         |     8 → 9 | shorter lines, and it fits at 57 % instead of 34 %         |
| 25 components #6, Auto-layout and Tidy up  |   25 → 26 | fewer lines on lines                                       |
| 50 components #2, Auto-layout              | 166 → 175 | 154 in a wrong boundary → 0, but it fits at 18 %, was 35 % |
| traces 24 #1, import                       | 270 → 273 | fewer lines on lines                                       |

Run it again with `src/test/crossings/report.test.ts`; its first lines say how.
