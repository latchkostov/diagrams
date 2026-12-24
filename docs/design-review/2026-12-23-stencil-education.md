## Stencil education (first ten entries)

- **Chrome budget (`docs/UX-PRINCIPLES.md` rules 2, 5, 9).** Zero new top-bar controls, zero toolbar buttons,
  zero new floating badges and no "learn mode". All content lives inside existing surfaces:
  - **Inspector About (`NodeSettings.tsx`).** A single collapsed-by-default **About** `Disclosure` at the
    bottom of the node inspector (only for stencils with an education entry, including vendor children via
    `baseStencilId`). Expansion is remembered by `Disclosure`; main identity, planning and simulation controls
    stay above the fold, and the prose chunk (`StencilAbout` + `src/stencils/education.ts` + `stencils` i18n
    catalog) downloads only when opened.
  - **Stencils library drawer (`StencilDrawer.tsx`).** Adds an **About** section below **In a simulation**
    for covered stencils, reusing the same `StencilAbout` component and i18n keys.
  - **Edit-mode node hover card (`NodeTooltip.tsx`).** Reuses the existing `.node-tip-desc` slot to show the
    one-line `does` summary (falling back to `stencilDescription` for uncovered stencils), loaded lazily on
    first hover with the `stencils` catalog.
  - **Library & Add rail (`GalleryView.tsx`, `Palette.tsx`).** Stencil library tiles show the one-line `does`
    in their existing `.tile-desc` paragraph. The compact Add rail buttons have no inline description line, so
    their row density stays untouched and their existing native `title` tooltip uses the one-line `does`.
- **Surfaces deliberately skipped.**
  - **Live-mode node hover card (`HoverCard.tsx`).** Shows live vitals, verdicts and problem rows with no
    stencil description slot, and is bundled into the read-only HTML viewer. Skipped so live telemetry stays
    focused and the skill viewer stays within its size ceiling.
  - **Add rail row body (`PaletteItem`).** Keeps its single-row icon + name + add layout rather than expanding
    every rail item into a multi-line card.
- **Honest simulation claims.** Every "What limits it" entry matches what `src/sim/` enforces today and names
  unmodelled behaviour explicitly where relevant (PostgreSQL server connections/query slots, Lambda cold
  starts, F5 iRules and probe detection delay, and unknown external API ceilings without configured quotas).
- **Accessibility and layout.** `StencilAbout` renders a semantic `<dl>` with translated `<dt>` labels
  (**What it does**, **What limits it**, **How to fix problems**) and plain `<dd>` paragraphs — no colour-only
  signals, full keyboard reachability through existing `Disclosure` and drawer navigation, and clean wrapping
  in narrow inspector panes and RTL.
- **Viewer exclusion.** `src/stencils/education.ts` is listed in `FORBIDDEN` in `scripts/interactive-viewer.ts`
  and unreachable from `viewerEntry.tsx`, keeping the skill zip unchanged.
- **Follow-ups.** Remaining catalogue coverage (P9 families), rich About metadata, translations and optional
  hover-to-About navigation are tracked in `docs/backlog/2026-12-23-stencil-education-followups.md`.
