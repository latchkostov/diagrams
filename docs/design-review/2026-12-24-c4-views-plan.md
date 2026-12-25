## C4 views: the first release

**Recommendation: let people collapse a boundary.** Someone with an ordinary diagram draws boundaries around its parts
(Ctrl+G, which exists), chooses **Collapse all**, and has a summary to show in a meeting: one card per part, with its
connections rolled up. **Expand** opens a part in place. It needs one optional field on a boundary and no new file
format. Two PRs make it useful; four finish it.

This replaces the first step of the [research](../research/c4-views.md) (read-only drill-down in hand-written v3 files).
Its [simulation rules](../research/c4-views.md#4-simulation-across-levels) and its
[decision on double-click](../research/c4-views.md#navigation-and-the-double-click-conflict) still hold.

One thing changed since it was written: **boundaries can now sit inside each other** (`group` on a boundary,
`src/model/groupHierarchy.ts`). The hierarchy the research wanted from a new format is already in today's files.

PRs 1, 2 and 3 are built. What building them changed is in the UX reviews of
[collapsing](2026-12-24-collapse-boundaries.md) and [Live](2026-12-25-live-on-a-summary.md); the Lab shows
the real thing (`?view=lab&preset=collapsed-boundaries`). What the prototype showed first is [below](#7-what-the-prototype-showed).

## 1. What people do with it

|                      | A. Collapse a boundary (recommended)                                                      | B. Saved views (the research)                                                                 | A0. Collapse, never saved          |
| -------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------- |
| **Sees**             | The same diagram; collapsed boundaries are cards                                          | A separate Context drawing, a breadcrumb and a view picker                                    | As A                               |
| **Clicks**           | Select, Ctrl+G, name it, **Collapse**. Or View ▸ **Collapse all**. **Expand** on the card | Classify elements as system, container or component; create a view; place its cards; open one | As A                               |
| **Saves**            | Which boundaries are collapsed. Positions never change                                    | Elements, relationships, views and a layout per view, in `diagrams/v3`                        | Nothing; a shared link opens whole |
| **Old app versions** | Open the file, show it expanded, keep the field                                           | Refuse the file (`src/interop/native.ts:113`)                                                 | No change                          |
| **Work to do first** | None, if the diagram has boundaries                                                       | A second drawing to make and keep up to date                                                  | None                               |

A gives the summary from work people have already done. B can come later on top of A (section 2). A0 can't produce the
link you send before the meeting, which is half the value.

The steps in A:

1. Open a diagram that has boundaries, or draw some.
2. View ▸ **Collapse all**. Each outermost boundary becomes a card. A boundary that holds more than half of the
   components _and_ has others inside it ("AWS · us-east-1") is the picture's frame: it stays open and its children
   collapse.
3. Share it, export a PNG or present. All of them show what's on screen.
4. Click **Expand** on a card when someone asks. The rest stays collapsed.

With no parts to collapse, Collapse all isn't in the menu; Ctrl+K finds it and says how to make them (Ctrl+G).

**While something is collapsed, nothing can be moved, connected or added on the canvas.** The summary's positions are
computed, so a drag has no honest place to be saved. Selecting, Properties, renaming and deleting a component still
work. A drag says "Expand all to move, add or connect things", with that button.

## 2. The file

```ts
export interface DiagramGroup extends DiagramBoxElement {
  label: string;
  tone?: GroupTone | string;
  borderRadius?: number;
  /** Shown as one card, its contents rolled up. Only how it's shown: never changes positions, checks or a run. */
  collapsed?: true;
}
```

```json
{
  "id": "fulfilment",
  "label": "Fulfilment",
  "group": "aws",
  "x": 1910,
  "y": 230,
  "width": 680,
  "height": 280,
  "collapsed": true
}
```

- Absent means expanded; `false` is never written. Any value other than `true` reads as absent.
- `format` stays as it is. **Old files** open unchanged. **Old apps** show the diagram expanded and keep the field when
  they save, because `preserveUnknown` puts unknown boundary fields back (`src/interop/native.ts:855-862`).
- For the same reason, once the canvas can expand a boundary (PR 2), `collapsed` has to join `KNOWN_GROUP`, or a save brings the old value back. Not before: until then, being unknown is what keeps it in the file. `borderRadius` was missing there: the same bug, fixed in PR 1.
- `src/model/collapsed.ts` is the only code that knows how a file keeps it, apart from the type and the schema.

**Whose state is it?** Collapsing is what _you_ see, like Show ▸ Dependencies. It lives outside the editor's document
state, so it isn't an Undo step and isn't sent to a room. It's written into the file when the file is saved, shared or
exported, where `withPrivacyField` already adds a field (`src/interop/useInterop.tsx:358`). In an example, and in
anything read-only, it lasts for the visit: it must not count as the first edit, which creates a library copy
(`src/lib/diagramIO.ts:815-834`).

| Reads or writes a diagram | What happens to `collapsed`                                                                                                                                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native file, share link   | Written and read. The schema has to gain it or types fail (`src/model/diagramSchema.ts:219`)                                                                                                                           |
| "Your diagrams"           | Reopens as you left it. The thumbnail keeps showing the whole diagram (`src/lib/thumbnail.ts:34`)                                                                                                                      |
| Rooms                     | A room starts with the host's value; after that each person's own, like the view (`src/collab/schema.ts:24`). Never an edit, so nothing to merge. No new record kind: old apps refuse those (`src/collab/guard.ts:87`) |
| Undo                      | Not a step. Undoing a change inside a collapsed boundary expands it, so the change is seen                                                                                                                             |
| Copy and paste            | Copying a card copies the boundary with its contents (`src/editor/clipboard.ts:82`). The copy arrives expanded                                                                                                         |
| draw.io                   | `dg_collapsed` beside `dg_border_radius` (`src/interop/drawio/write.ts:133`). The drawing itself is whole                                                                                                              |
| Mermaid                   | Whole diagram, field dropped, as other boundary styling is. An export of the summary can come later                                                                                                                    |
| SVG and PNG               | What's on screen: they copy the live canvas (`src/interop/image.ts`)                                                                                                                                                   |
| Interactive HTML, embeds  | Same canvas component. Opens collapsed, can be expanded; nothing saved                                                                                                                                                 |
| Skill viewer              | Opens collapsed, and expands, as in Interactive HTML                                                                                                                                                                   |
| Agents                    | `describe_diagram` still describes everything. It marks collapsed boundaries, and boundary updates accept `collapsed` (`src/ai/ops.ts`). Not `set_meta`: this belongs to one boundary                                  |
| Skill's validator         | Checks that it's true or false (`skills/livediagrams-full/scripts/lib/check.mjs`). Its format reference is generated from the schema                                                                                   |
| Checks                    | Not read. A finding never appears or disappears because something is collapsed                                                                                                                                         |
| Comparison                | Ignored, next to position and size (`src/model/diagramDiff.ts:102-111`). Otherwise collapsing shows as "1 boundary updated"                                                                                            |

**Must be right the first time:**

- A system _is_ a boundary. There is one hierarchy, `group`. A diagram can't be cut by team and by region at once.
- The field sits on the boundary, not in a list at the top of the file.
- Collapsing never rewrites a position.

**Can wait,** and still fits: positions people choose for cards (`card?: { x, y }` on the boundary); a system's
description and owner; C4 kinds as labels; named views (a top-level `views: [{ name, collapsed: [ids] }]`, where today's
field remains the default view).

## 3. The simulation

**One run over the whole diagram, whatever is shown.** This is nearly free: Live already runs on the document, not on
the drawn graph (`src/live/LiveSession.tsx:164`). Collapsing during a run doesn't restart or change it.

|                               | What a collapsed boundary shows                                                                                                                                                                                                       | When  |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| **Trouble inside**            | The worst state's colour on the border, plus words: "RequestShipment is down +1"                                                                                                                                                      | PR 3  |
| **Particles**                 | They travel on the rolled-up line. The scene finds paths by edge id (`src/live/liveScene.ts:328`), so it needs an alias from each connection to its drawn line. A trip inside a card isn't drawn                                      | PR 3  |
| **Rates**                     | On the lines (hover), not on the card. See below                                                                                                                                                                                      | PR 3  |
| **What breaks first?**        | Still one component at a time, over everything. A row adds its boundary's name: "PSP router, in EKS · payments core". Ranking whole systems is a different question; boundary faults (`src/model/faults.ts:5`) make it possible later | PR 4  |
| **Checks**                    | A count on the card. Opening a finding expands its boundary                                                                                                                                                                           | PR 4  |
| **Show capacity**, cost hints | Capacity never sums inside a system: the card names the limiting component. Costs do add up, so a subtotal per boundary is a good follow-up to #535                                                                                   | Later |

**How PR 3 works.** Live keeps running on the document. While something is collapsed, the summary's own lazy code puts one
object on the canvas's store, as the zoomed-out tiles do. Live asks it, once per frame, for the same snapshot as drawn:
each particle on its drawn line, trips inside a card left out, counts added up per line and per card. Without a summary
there is no such object and nothing to download. The engine, the controller, the event log and the run's results never see it.

What points at a component in Live does one of two things. Live's own pointing (narration, a traced message, slow motion,
trouble) lights the card and leaves the view alone. A person asking for one component (Details, Properties, a picker in
the simulation editor) opens its boundary.

**What building it changed.**

- Live needed no alias in its scene. Handing it a snapshot with the drawn ids was enough, so its paths, crowding, arrival
  marks and hit-testing work as they are.
- Trouble has more states than "down": seven, in a fixed order. Recovering had to be one of them, as the losses of an
  outage stay in Live's rolling counts for ten seconds after it.
- At the zoom of a whole picture a sentence doesn't fit a card. The tile counts instead ("2 failing").
- Live drew no messages below 60% zoom. A summary is mostly seen there, so on a summary it does.
- Collapse and Expand were in Edit only. A run is where people want them, so they are in Live too.

**No "in" and "out" rates on the card.** The prototype had them, and in Payments ledger they misled: "EKS · ledger and
payouts" said 1.3k/s in, while Kafka received 321/s. Four components inside read the same topic, so every message
counted four times. The research defines this number carefully (delivery attempts, not orders), but a card in a meeting
has no room for the definition.

## 4. UX

- **Nobody who doesn't use it sees it.** No new button in the top bar or on the canvas. A selected or right-clicked
  boundary has one more action.
- **Menus** (`src/editor/actions.ts`): `group.collapse` and `group.expand`, one shown at a time, on a boundary and in its
  inspector; `view.collapse-all` and `view.expand-all` in View and Ctrl+K, only when the diagram has boundaries. The
  boundary menu stays within 12 items. No default shortcut in the first release.
- **On the canvas:** a card always has an Expand button. An open boundary shows Collapse only when selected or hovered.
- **Double-click** keeps opening Properties, on a card too.
- **Words:** Collapse and Expand; "boundary" stays the one noun. "C4", "system" and "container" don't appear in the UI,
  but Ctrl+K finds the actions by those words.
- **Breadcrumbs:** none. You never leave the diagram, so there is no "up".
- **Keyboard:** a card is one stop in the canvas's reading order. Its actions are in the context menu and the inspector.
  Focus moves from the card to the opened boundary and back. Hidden components are skipped
  (`useCanvasNavigation.ts:182,214,419` already skips `hidden`).
- **Screen readers:** "Fulfilment, collapsed boundary, 3 components". Expanding announces "Fulfilment expanded".
  Rolled-up lines name both ends and the count.
- **Finding something hidden** (Ctrl+K, a finding, Undo, an agent's change) expands its boundary first. Live's narration
  highlights the card instead: the picture shouldn't jump while someone is presenting.
- **Camera:** the boundary you open stays where it was, and moves only as far as needed to be seen. Collapse all and
  Expand all fit the view.
- **Phones:** the card's button is a 44 px target on screen. The summary doesn't fit a phone either, so it needs the
  existing zoomed-out tiles.
- **Themes and right-to-left:** the card uses the boundary's own tone and existing tokens. Its text and button follow
  the page's direction; the diagram isn't mirrored.
- **Presenting:** Expand stays, as the one control on a card. It isn't in PNG, SVG or video.

## 5. The code

**The seam already exists.** Show ▸ Dependencies hides edges in the drawn graph and leaves the document alone
(`src/canvas/dependencyVisibility.ts:38`, used in `src/canvas/selection/useCanvasNavigation.ts:562`). The graph reaches
React Flow in one place (`src/canvas/CanvasView.tsx:1745`). The summary is a second projection there.

| Module                                                                | Change                                                                                 |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| New `src/canvas/summary/project.ts`                                   | Pure: diagram + collapsed ids → cards, lines, positions and the alias map              |
| New `src/canvas/summary/`, loaded on demand (`defineLazySurface`)     | The card, its CSS, the projection                                                      |
| `CanvasView`, `useCanvasNavigation`                                   | Use the projection when anything is collapsed; turn off dragging and connecting        |
| `src/editor/`                                                         | The collapsed set (beside the document, not in `useEditor`'s history) and four actions |
| `native.ts`, `diagramSchema.ts`, `convert.ts`, draw.io, `diagramDiff` | The field                                                                              |
| `src/live/liveScene.ts`, `NodeBadges.tsx`, `FrameDetail.tsx`          | Nothing: PR 3 hands Live the drawn ids (`src/canvas/summary/live.ts`, `trouble.ts`)    |

**Bytes.** Minified and gzipped, the prototype's projection is 1.5 kB and its card 0.7 kB, plus 0.8 kB of CSS. All of
that loads later. The canvas itself gets the seam, the actions and the lazy wrapper: **I estimate 0.6 to 0.9 kB of the
3.8 kB** that #540 leaves. That part isn't measured. PR 3 was estimated at 0.5 kB of Live's 0.8 kB. Measured, it
is 150 bytes, without a trim: everything only a summary needs is in the summary's own code (now 9.9 kB).

A file that opens collapsed must load the summary code before its first paint, or people see the whole diagram jump.

**Refactoring needed:** only one. Some canvas code reads all of React Flow's nodes and assumes they are the document's:
fitting, the selection box, badges, presence, Checks markers. PR 2 lists those readers and gives each either the drawn
or the document's nodes. `useEditor` and the engine stay as they are.

## 6. The PRs

1. **The field.** Types, schema, reading and keeping it, draw.io, comparison, generated format reference. The canvas
   doesn't know it yet. Nothing sets it. _Harmless._ Tests: round trips through the rows of the table that exist by then; a save keeps it; parity goldens unchanged.
2. **Collapse and expand.** Projection, card, actions, saving, keyboard, camera, the zoomed-out tile. Live shows the
   diagram expanded. _This is the first release._ Tests: the projection on every shipped example (no overlaps, every
   connection drawn or inside a card, order kept); browser tests for the steps in section 1, for keyboard focus and for
   "a drag changes nothing"; both themes; an example isn't copied to the library; a room partner sees no change.
3. **Live on a summary.** _Built._ Messages and rates on lines, trouble on cards. Tests: the same seed gives the same run, collapsed or
   not; particles stay on drawn lines; collapsing mid-run doesn't restart.
4. **Everywhere else.** _Built._ Checks counts, names in What breaks first?, agents, the skill viewer. Tests per surface and the
   size of the zip.

Each can be the last one. After them, by demand: moving cards, a Mermaid C4 export of the summary, named views.

## 7. What the prototype showed

Three layouts, on the serverless orders example (22 components, with five boundaries added), Payments ledger (49) and
Delivery dispatch (40), both as shipped. Sizes are the zoom at which the whole picture fits 1200 × 640, for all three and
for Black Friday (60).

| Fit zoom           | Collapsed to | Kept: cards as big as their boundary | Squeezed: small cards, empty stretches shortened | Arranged: a new layout |
| ------------------ | ------------ | ------------------------------------ | ------------------------------------------------ | ---------------------- |
| Orders, with parts | 5 cards + 5  | 0.47                                 | **0.61**                                         | 0.52                   |
| Payments ledger    | 9 cards + 4  | 0.23                                 | 0.40                                             | **0.51**               |
| Delivery dispatch  | 13 cards + 4 | 0.24                                 | 0.29                                             | **0.41**               |
| Black Friday       | 10 cards + 3 | 0.22                                 | 0.32                                             | **0.37**               |

- **Kept is out.** I expected it to win because nothing moves. It leaves huge empty cards and text exactly as small as
  before.
- **Squeezed is the choice.** Everything stays left of, right of, above or below what it was, so people recognise their
  own picture, and opening one part barely disturbs the rest. Arranged often fits better, but it's a different picture
  each time something opens.
- **It works on diagrams nobody prepared.** Payments ledger goes from 49 components and 53 lines to 13 boxes and 15
  lines.
- **It doesn't work without good boundaries.** Nine of the 25 shipped examples with boundaries collapse to a single card. The
  feature depends on people drawing parts.
- **Moving things had to go.** Computed positions and dragging don't mix; that's why section 1 locks them.
- **Opening a card near the edge put it off screen,** hence the camera rule.
- **Cards need a zoomed-out form.** Our smallest readable text is 10.5 px (`src/canvas/detail.ts:2`), and the prototype's card names fall under it below a zoom of 0.5. Payments ledger fits at 0.40, so PR 2 also needs bigger names on cards.
- **Boundaries that only look nested broke it.** In the AKS example, AKS sits inside Azure without a `group`, so two
  cards landed on top of each other. A boundary drawn inside another has to count as inside. With that, no cards overlap in any of the 25.
- **Dependencies are the noise that's left.** Merging them into one line per pair helps. Show ▸ Dependencies hides them.

Not tried: annotations (left out of the prototype), right-to-left, a screen reader, the zoomed-out tiles, and a real
phone layout.

## 8. Risks and open questions

**Risks**

- _Code that assumes drawn nodes are the document's._ The largest one, and the reason PR 2 is the big PR.
- _Annotations._ A note inside a collapsed boundary hides with it; a zone around cards is squeezed like an open boundary.
  Connections to a shape follow the shape. Untested, so PR 2 starts there.
- _Large diagrams._ The projection runs when something is collapsed or edited, never per frame. PR 2 measures it at 5,000
  components.
- _"I can't move anything."_ If people hit this often, movable cards come before PR 4.

**Questions**

| Question                                            | Recommendation                                                                                                       |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| **Owner decides:** is the collapsed state saved?    | Yes. A shared link then opens on the summary you prepared. "No" means no format change at all, but also no such link |
| **Owner decides:** is a system always a boundary?   | Yes. The other answer is separate elements in v3, and a much larger first release                                    |
| Should a room share it?                             | No. Each person opens what they need. Watch together may follow the host later                                       |
| Should new files or examples open collapsed?        | No. One example with parts can show it off, expanded                                                                 |
| Merge connections of different kinds into one line? | One line for messages and one for calls, per direction; one for dependencies, with a head at each end that has one   |
| What does a line that stands for several say?       | "5 connections", and the list on hover. A single one keeps its own label                                             |
| Do nested boundaries remember their own state?      | Yes. Expanding the outer one shows the inner ones as they were                                                       |
