## Traffic from a CSV file: what was left out

- **The drop target doesn't show which source it will use.** The "Drop to open" screen covers the canvas. The dialog's
  **Starts at** shows it afterwards, and it can be changed there.
- **Several series at once.** A file with one column per source fills one source at a time.
- **CloudWatch's graph export and Datadog's widget export have no documented columns.** They are read by shape and were
  tested with made-up files in the layouts people describe. Check them against real exports.
- **A graph export with one row per series** (times across the top) is refused with an explanation. Read it once a real
  sample or documentation shows the layout.
- **A last row that was cut short but stands in its usual place** looks like less traffic. Only the person knows.
- **A day longer than ten minutes of play** needs a longer limit in the file format, the engine and shared Live sessions.
