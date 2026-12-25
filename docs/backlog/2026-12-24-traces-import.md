## Traces: what the import leaves out

From [the plan](../research/trace-import.md), in the order it would help.

- **More than one call per request.** The simulation makes one call per connection, so a service called 4.2 times per
  request gets less traffic in Live than measured. Needs a setting in the model.
- **Files over 8 MB.** One line at a time in a worker would do it; the pause on the page is about 0.2 s at the limit now.
- **Network time between services.** The caller's span minus the callee's. Connections have no measured delay yet.
- **Stores that fail.** A database's measured error rate is in the report and counted with its caller.
- **Update a diagram from newer traces**, keeping the layout.
