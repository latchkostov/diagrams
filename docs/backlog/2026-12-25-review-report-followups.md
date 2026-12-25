## Review report: what's left

- **For agents.** The skill's command line can't make the report: it has the checks but no simulation engine, and its zip
  has no room for one. A report of only components and checks would leave out what the report is for. If the tools ever
  carry the engine, `src/report/sections.ts` and `markdown.ts` need nothing from the browser.
- **A light picture from the dark theme.** The canvas has to be drawn again in the other theme, as the Interactive HTML
  export does in its viewer.
- **A large diagram on paper.** One landscape page is too small for about 40 components or more. Cut it into a page for
  each boundary.
- **Compare with an earlier report**, once Compare two versions is in: what changed in the results, not only in the
  diagram.
- **Printing on an iPhone or iPad** hasn't been tried on a device. Safari there may print the app instead of the report;
  saving the HTML and printing that works either way.
