## Keyboard focus during a camera move

A card could briefly show its description and then lose it when the camera started
to bring it into view. The tooltip already tracks the card. It now stays attached
during programmatic moves, including Fit, while the original card still has focus.
The tooltip remembers the pointer position at focus and at each camera move.
This lets it ignore mouse enter and leave events caused by a card moving
under a resting pointer, even after an instant fit with reduced motion. Blur and
Escape still remove the tooltip and restore any previous screen reader description.

Pressing Shift before Tab could stop the camera with the focused card partly
hidden. Firefox could then move focus to the page. The camera now waits for a
non-modifier key before interrupting a fit. Pointer and wheel input still interrupt
it. A wheel pan closes an open tooltip, but subsequent ticks leave time for a new
hover over a different card to take effect.

The checks cover a keyboard move from 15% zoom with the pointer on the previous
card, instant Fit and 100% zoom under reduced motion, holding Shift during the
move, wheel interruption, hover between wheel ticks and returning to a selected
card with Shift+Tab. The return case checks placement after the camera settles
and dismissal after Escape. No new controls or settings.

On a 375 px screen, closing the focused card's tooltip on blur let Chromium
snap the Inspector by 44 px between pressing Cache rules and releasing the
pointer. The release landed on Copy ID. Waiting for focus was too late, so
the Inspector suspends snapping while its body is pressed. Restricting that
rule to disclosure buttons still lost three out of three taps on Copy ID.
The touch check verifies the copied ID, and the Arabic and pseudo-localized
checks confirm that Cache rules expands on the first click.

The read-only HTML viewer never enables Edit-mode card tooltips. Its build
now omits their event handlers and rendering while keeping Live readouts.
The downloadable skill ZIP measured 826,819 bytes after regeneration,
down from 828,856 bytes. Regenerating with the recording changes in #482
brought the ZIP to 826,869 bytes. The size limit and reserve are unchanged.
