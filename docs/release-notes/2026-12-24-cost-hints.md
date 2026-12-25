## Monthly use: what a design would cost to run

Open **Inputs & capacity** in Live and expand **Monthly use** to see what each component would use if this traffic ran
all month: requests, GB-seconds, instance hours, operations, tokens, in the units the vendor's price page uses. The inspector shows the same for the selected
component. Every number can show how it was worked out, and says so when it can't be known. When something that isn't
counted would change a number, such as a circuit breaker that would open or more traffic than a component can take, its
row says that too.

Prices are optional and yours. Click **Add price**, type what your vendor quotes, press Enter. One price serves every
component of that kind. The total says "about", the day the prices were typed and what's missing from it. The app ships
no prices, looks none up and converts no currency. **Compare with** shows the difference from when you opened the panel,
or from another saved simulation, and follows edits to it and Undo, also while Live is paused. **Copy as table** pastes into a spreadsheet.

The new example **Long polling: fewer requests, bigger bill** shows a design with a tenth of the requests that costs
more.

Prices are saved in the file (`prices`, and `costInputs` on a component) and kept by import, export, share links, rooms
and Undo. A file without them doesn't change. Agents can read monthly use with `describe_diagram`'s `cost` option and
set prices with `set_meta`. Details: `docs/COST.md`.

A price or cost setting changed during a run no longer counts as a change to the run. In a room, people who watch the
host's run see those changes at once. An exported file and other read-only views show what's missing ("Memory not set")
without asking for it. The list of file types in the
drop target now loads when it's first shown, and so does the code that keeps the "copied" notice clear of the bars. That
made room for this in the canvas.
