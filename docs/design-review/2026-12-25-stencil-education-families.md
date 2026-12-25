## Stencil education: every stencil has an About guide

- **No new controls** (`docs/UX-PRINCIPLES.md` rules 2, 5, 9). The guides use the **About** section at the bottom of the
  inspector, collapsed by default, and the one in the library drawer.
- **Tiles, Add rail tooltips and hover cards keep each stencil's own description.** A family's first line there would make
  every service or firewall read the same, just where people compare them, and would show English in 37 languages.
- **Loading.** The drawer opens at once; only its About section waits for the text, and says so to screen readers. If the
  download fails, the section says that and offers Retry in place (the drawer's backdrop would cover a toast), and the
  rest of the drawer keeps working.
- **Honest text.** A guide names what the simulation leaves out (shard throughput, cold starts, DNS caching). Its advice
  names controls that exist for every stencil that shows it. Tests check both against the engine.
- **Languages.** Until the Languages pass, the 45 new guides show in English under translated headings.
