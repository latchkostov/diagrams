# Your own traffic: a CSV becomes a simulation

Roadmap feature 6. Status: built on branch `traffic-csv`, 2026-12-24.

## What people get

Drop a CSV of time and requests on the canvas, or on a source, and a dialog shows what was read, the curve, and the
stages it becomes. **Play it** adds an ordinary simulation to the diagram (one undo step) and plays it in Live. In the
simulation editor, **From a CSV file…** under a traffic entry's shape replaces that entry's shape instead.

The file is read on this device and isn't kept: only the stages are saved.

## What the exports look like

| Source                          | Layout                                                                                                                                                       | Known from                                                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Grafana, panel ▸ Inspect ▸ Data | One quoted header row of display names, a time column first, one column per series, empty cell for null, CRLF. The separator follows the browser's language. | Source: [`csv.ts`](https://github.com/grafana/grafana/blob/main/packages/grafana-data/src/utils/csv.ts)                                |
| Grafana, Download for Excel     | UTF-16 LE with a BOM, tabs. Older versions: a first line `sep=,`                                                                                             | Source: [`download.ts`](https://github.com/grafana/grafana/blob/main/public/app/features/inspector/utils/download.ts)                  |
| Grafana, Formatted data         | Values with their unit: `312 req/s`, `1.25 K req/s`                                                                                                          | Same source: the field's display text is written                                                                                       |
| CloudFront reports              | Name and value rows first (`Granularity`, …), then a header with `TimeBucket` and `Requests`                                                                 | [AWS documentation](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/cloudwatch-csv.html)                            |
| CloudWatch Logs Insights        | The query's own columns: `bin(5m)`, `count(*)`                                                                                                               | [AWS query examples](https://docs.aws.amazon.com/AmazonCloudWatch/latest/logs/CWL_QuerySyntax-examples.html)                           |
| CloudWatch metric graphs        | **Not documented.** Read by shape: any rows of names and values above the data, then a time and one column per metric                                        | No official description found                                                                                                          |
| Datadog, Download as CSV        | Offered for time series widgets, **columns not documented**. Read by shape: one column per series, or one row per time and group                             | [Datadog documentation](https://docs.datadoghq.com/dashboards/widgets/configuration/)                                                  |
| Prometheus                      | No CSV of its own; its API gives Unix seconds with a fraction and the value as text. Tools write label columns, a value and a timestamp                      | [Prometheus HTTP API](https://prometheus.io/docs/prometheus/latest/querying/api/), [promql-cli](https://github.com/nalbury/promql-cli) |

So nothing depends on a vendor's column names. The reader finds the rows that hold a time and a number, and takes the
row above them as the header. Names are only hints, always shown and always changeable.

## Decisions

1. **Count or rate is never guessed quietly.** A clear sign (`req/s`, `rate(…)`, `rpm`, `Sum` with `Period,300`,
   `count(*)`, `increase(…[5m])`) preselects a reading and names the sign. Without one, nothing is selected and **Play
   it** waits. Every reading shows the peak and total it would give, so a 60× mistake is visible beside the right answer.
   A counter that only grows (`http_requests_total`) is offered as a running total and turned into differences.
2. **Stages.** The rows become at most 480 equal steps; the best set of corner points for each number of stages is found
   exactly (dynamic programming), then the heights are fitted. The highest rate and its time are fixed, and the other
   heights are corrected so the total is the file's, as if played at its full length: at any speed the average rate is
   kept, and the dialog says that. The fewest stages within 5% of the curve are chosen, 16 at most;
   a person can ask for 2 to 40. The difference shown is measured on the stages that will be saved, after rounding.
3. **A compressed day, or the busiest ten minutes at real length.** See below.
4. **Saved, not a draft.** Someone who brings a file wants to keep the result. One Undo removes it.
5. **Gaps** are bridged with a straight line and counted aloud; when a file has gaps, "no traffic" can be chosen instead.
6. **Several series**: one column is chosen and named; all of them can be added up. A file with a row per time and group
   is added up unless one group is chosen.

## Speed: what the engine can do

Measured with the engine alone (Node 24, this 16-core PC, five components, 10 simulated minutes, the day extrapolated):

| Traffic               | Faster than real time | A whole day would take |
| --------------------- | --------------------- | ---------------------- |
| 0.05/s                | 4,900×                | 18 s                   |
| 1/s                   | 4,300×                | 20 s                   |
| 50/s                  | 1,400×                | 61 s                   |
| 1,000/s, one dot = 20 | 3,400×                | 26 s                   |

So the engine could work through a real day, but the app can't show or keep one:

- **The file format stops at 10 minutes** for every time in a simulation (`LIMITS.maxSimulationMs`), and so do the
  engine, the shared Live protocol and the replay checkpoints. Older versions skip a simulation that is longer, and
  lose it on the next save.
- **200,000 dots per diagram.** A day at 100/s is 8.6 million messages: one dot would be 43 or more, larger than many
  thread pools, which is where sampling stops being accurate.
- **Live plays at 8× at most.** A day in two minutes is 720×: a message crosses an arrow in about a millisecond, so
  nothing would be seen moving.

Therefore a file up to 10 minutes plays at its real length. A longer one is compressed to 2 minutes by default, and the
busiest 10 minutes at real length are one choice away. The dialog, the simulation's description and its first note
all say what compressing changes: the rates are the file's, but there is far less time for a backlog to build up, while
autoscaling, cooldowns, retention and timeouts keep their normal length.

## File format

No change. The result is a `ramp` with stages, notes on the timeline and a description. `scale` is set only when the
traffic wouldn't fit the dot limit at one dot per message.

## Edge cases

One column, text, no numbers, no times, all the same time, one row, all zero, negative numbers (read as 0, counted),
unsorted rows, repeated times (rates averaged, counts added), empty cells, a byte order mark, UTF-16, Windows-1252,
`1,234` that could be either number (asked), day and month that could be either (the shorter span wins, changeable), a
million rows (read in slices, the page stays usable, cancellable), files over 100 MB (refused before reading).

## Left out

Playing a day at real length (needs a longer format limit and a view without moving dots), pasting cells, several
sources from one file, message types from a column, XLSX.
