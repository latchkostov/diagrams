# Review report: one document from what the app already knows

Status: built, 2026-12-25. What is left: [backlog](../backlog/2026-12-25-review-report-followups.md).

## What people get

**File ▸ Export as ▸ Review report…** (also in Ctrl+K) opens a dialog that puts one document together: the picture, what
the diagram is made of, capacity, the saved simulations with their expectations, what breaks first, the checks, monthly
use, and what all of that assumes. A preview shows the exact page. It can be saved as one HTML file, printed or saved as
a PDF, copied as Markdown for Confluence, Notion or a pull request, or saved as an `.md` file.

The numbers are the app's own. The report shows what each panel would show, side by side and with a date, so the evidence
outlives the tab.

## Decisions

1. **Two formats, from one model.** The report is built once as a list of sections made of paragraphs, lists and tables
   (`src/report/document.ts`), and two small writers turn it into Markdown and HTML. Both always say the same.
   - **HTML**: one file, no scripts, styles inside, the picture embedded, its own Content-Security-Policy that loads
     nothing. Always light, because it's a page for reading and paper. It has page rules that work on A4 and Letter.
     Printing it is how a PDF is made, so there's no PDF writer to download or maintain.
   - **Markdown**: GitHub's tables. A picture can't travel inside text (GitHub, Notion and Confluence all drop embedded
     image data), so the Markdown has the diagram as a Mermaid block instead, which GitHub and Notion draw. A diagram too
     large for Mermaid's own limits says so in one line.
   - Word and Confluence's own format are left out: both read the HTML or the Markdown.
2. **Same numbers as the panels, by using the same code.** Capacity comes from `capacityView`, monthly use from
   `costReport`, simulations from Run simulations' worker, outages from What breaks first's workers, findings from the
   Checks worker. Where a panel's wording lives inside its component, the words move to a small file that both use:
   outages, the traffic check, what an expectation measures, a traffic shape. Tests compare the report with the panels.
3. **One choice of traffic.** Capacity, monthly use and outages each need to know which traffic to assume. The dialog has
   one choice for all three, starting where What breaks first starts: the diagram's own rates if a source sends anything,
   otherwise the first saved simulation. Each section says which traffic it used. Saved simulations always play their own.
4. **Work starts when the dialog opens**, because the preview is the point of the dialog. Nothing heavy runs on the page:
   checks, simulations and outages stay in their workers, one after the other, so they don't slow each other down and
   run into their time limits. Unticking a section stops its work, closing the dialog stops everything. Each running section has its
   progress. Saving and copying wait until every ticked section is ready.
5. **A section with nothing to say isn't offered.** Without saved simulations its box is off and says "No simulations saved". If a
   section turns out empty after the work, the report says so in one line ("Nothing found. 25 checks ran."). Never an empty
   table.
6. **Assumptions can't be unticked.** A review report without "these are simulated numbers, not measurements" would be
   misleading. The first page says it in one sentence and the last section in full: what's estimated, what isn't
   modelled, the seed, the simulated time, the app's build.
7. **Nothing is quietly weaker than it is.** An expectation whose time never came is "Not decided", not passed. A
   simulation stopped at 60 seconds, left out for time or too big to play is named. Hidden findings are listed with their
   reason, and checks that are off are counted.
8. **Private diagrams** can be exported, as with every other export that stays on the device. The dialog says that anyone
   with the file can read everything in it, and the report's first lines say that the diagram is private.
9. **Caps, said aloud.** Tables stop at a fixed number of rows and end with "and 214 more". The limits are far above what
   anyone reads. What's cut is always the least important end: small outages, suggestions before warnings, and never a
   simulation or an expectation that failed behind ones that passed.
10. **The language of the app**, with its number and date formats, and right-to-left pages where the language is.
11. **The picture is what the canvas shows**, as with Export image: collapsed boundaries stay collapsed, and the colours
    are the current theme's. The dialog says so in the dark theme, because most reports are printed. What Live or
    Inputs & capacity draws on the diagram is left out (`bare` in `src/interop/image.ts`).

## Text from the diagram is data

Names, notes and descriptions are never markup of the report. The model carries plain strings and the writers escape them,
so there is one place per format to get it right.

- Markdown: line breaks become spaces in names and `<br>` in cells; backslash, backticks, `*`, `_`, `[`, `]`, `<`, `>`, `|`,
  `~` and `$` are escaped; so is anything at the start of a line that would open a list, a heading or a quote. `@name` and
  `#123` get an invisible character, so pasting a report in a pull request never notifies anyone or links to an issue.
- HTML: `&`, `<`, `>` and quotes are escaped, and names are isolated so right-to-left text doesn't disturb its line.
- Descriptions and notes are Markdown in the app. The report keeps their paragraphs, lists, bold and code, but no HTML
  and no images. Links stay links only for `http`, `https` and `mailto`; others become their text.

Text can also hold marks nobody sees: controls, line separators and marks that reorder what's around them. They are taken
out where text is written, never in the diagram itself. To the engines, two ids or keys that differ only by such a mark
are two things, so cleaning the diagram would change its numbers. Every report leaves `buildReport` through
`cleanReport`, which goes over each piece of text in the finished document, and Mermaid gets a copy with clean labels and
the ids as they are. `src/report/sameNumbers.test.ts` holds the report to the panels' numbers with names like that.

## Edge cases

- A diagram without traffic: capacity, outages and monthly use say that nothing sends anything.
- A diagram of only notes: their words and the picture, without the sections that need components. No line says that
  numbers are estimates, as there are none. Mermaid can't draw notes, so the Markdown says to save the report as HTML.
- An empty diagram: the menu item is there, and the dialog says that there's nothing to report yet.
- Workers that don't start, or run out of time: the section says that it couldn't be worked out, and the rest is there.
- Someone in a room changes the diagram while the dialog is open: the report is about the moment it was opened. If the
  canvas changed before its picture was taken, the picture is left out with a line, never one of another version.
- Two components with the same name: the tables keep both.

## File format

No change. The report's choices aren't saved.

## Left out, for now

- The skill's command line can't make this report: it has no simulation engine, and its size limit has no room for one.
- A light picture from the dark theme. It needs the canvas drawn twice.
- Comparing with an earlier report. Compare two versions does that for diagrams.
- Choosing components: a report is about the whole diagram.
