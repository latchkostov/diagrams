## Checks, What breaks first?, agents and the skill on a summary: UX review

This is PR 4 of the [C4 views plan](2026-12-24-c4-views-plan.md#6-the-prs).

**Chrome budget.** Nothing new to press that wasn't there: the count is the one components already have.

**Checks on a card.**

- The count shows when Checks is open, like a component's. A card says nothing about findings nobody asked for.
- It sits half over the corner where Live puts its mark. Checks are off in Live, so the two never meet, and Live's trouble
  has the card to itself.
- A finding counts once per card, however many of its elements are inside. One about two cards counts on both, as it does
  on two components.
- Amber with ⚠ as soon as one of them is a warning. Blue with a dot for suggestions only. Components got the same: a ⚠ on a
  suggestion said more than was meant.
- A click filters the list and leaves the card closed: with five findings inside, there's no one place to go. A click on a
  finding opens its boundary.
- A line for several connections carries its own count, and the filter is named by its ends: "Mail → Orders".
- The filter is about the boundary or the line, not about the findings there were at the click. A finding that comes back
  or arrives later joins the list, and a new name shows in the banner. Opening the card keeps the filter: the next finding
  in the list is usually the next thing to look at. Deleting the boundary ends it, and so does the last finding going.
- A connection between two components of the same card counts on the card.
- Zoomed far out, a card has room for the selected finding's number or a count beside the +, not both. The number stays.
- A screen reader hears "5 findings in Orders", then the titles. More than eight titles end in "and 3 more". The five
  include the selected one, which has its own number beside the count. The "+4" looks like the four it counts.

**What breaks first?** The boundary is named only when it helps: the component is inside a card, so it can't be seen, or
another one has the same name. Named every time, it would push the longer names onto two lines for nothing. For a component
inside a card inside a card, it's the card on screen. The sentence, the callers and the lists keep plain names.

**Agents.**

- What's collapsed is how a person looks at the diagram. So an agent reads that person's own view, and collapsing makes no
  Undo step and reaches nobody else in the room. The AI panel's history does record it, without Undo.
- **A change inside a collapsed boundary opens it.** Of the ways to make it visible, this is the only one that shows the
  change itself: a mark on the card says that something happened, and then takes a click to find out what. The flash and
  Undo work as they do anywhere. Boundaries the agent didn't touch stay closed.
- An agent that means to keep the overview says `collapsed: true` in the same call. Then the card flashes, and the message
  still says what changed.
- One boundary collapsed by an agent stays where it was on screen. Several rebuild the picture, so the view fits it, as
  Collapse all does. This is the one time an agent moves the view, and only when asked for an overview.
- A boundary with nothing in it can't collapse. The agent is told so instead of getting a silent "ok", and so is a person
  who pasted the reply. What counts as "in it" is the canvas's own rule, for older files too.

**The skill.** An agent is told to collapse from about 20 components, when the boundaries are clear systems, and to leave
small diagrams alone. The viewer needed no new code.
