## Monthly use in Inputs & capacity

**Who and why.** Someone has drawn a system with its traffic and asks what it costs to run, what drives that, and what
a change does to it.

**Where it lives.** A closed section in the Inputs & capacity panel, right after Check traffic limits, and the same
closed row under a component's capacity in the inspector. A section, not a tab: the sliders that change the numbers are
in the same panel, and a tab would hide one behind the other. No new button, badge, check or menu entry. Nothing loads
or is computed until it's opened.

**What was weighed:**

- **Quantities first.** Without prices the list is grouped by kind, because requests and instance hours have no common
  order. With prices it is one list, biggest cost first.
- **One line per quantity.** The first version gave "Add price" its own line, which doubled the height of an unpriced
  list. The offer now sits beside the name.
- **Unknown is said, not zeroed.** "Set memory" is the button that fixes the missing number. "No traffic reaches it" and
  "messages go round in a loop" explain the ones that typing can't fix. Where nothing can be typed, such as an exported
  file, it reads "Memory not set" and "No prices are saved with this diagram".
- **Typing.** Click, type, Enter. Leaving the field saves too, Escape leaves it unchanged and keeps the panel open. One
  Undo step. The first price also asks for the currency, once.
- **One price per kind** is the default, and the form says so when it covers several components. The exception for one
  component is a checkbox behind the row's arrow.
- **"About", a date and what's missing** stay beside the total, so a copied screenshot carries them.
- **Never mixing currencies.** A component priced in another currency is shown and left out of the total, in words. A
  pasted price may carry the list's own sign ("$0.20"); another currency's is refused by name.
- **Said without opening the row:** that more arrives than a component, a queue's readers or something on the way can
  handle, that a circuit breaker would open, or that a simulation starts with it down. The number counts traffic that
  wouldn't be there, so it belongs beside it. It's said only where it's true: a queue's reader that falls behind doesn't
  mark the other groups, because a warning that's always visible has to be right. Smaller doubts, and how the number is worked out, stay behind the arrow.
- **The keyboard stays in the row** when a missing value is typed: the button that asked for it is gone by then, so focus
  goes to the row's arrow.

**Checked:** light and dark, 375 px, Arabic and right-to-left, typing prices with the keyboard only (focus returns to the
price), and the Lab preset **Monthly use** (no
traffic, quantities only, some prices, all prices, another currency and a changed kind).

**Left for later:** [follow-ups](../backlog/2026-12-24-cost-follow-ups.md).
