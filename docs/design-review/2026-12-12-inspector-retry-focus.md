## Keep the user's next keyboard action on the chosen control

When a connection's properties fail to load, pressing Enter on Retry requests focus
for Label. That request can stay pending throughout the download. In Chromium, focusing
the resize handle during a held retry worked until the panel appeared. At that point
the pending request took focus away from the handle.

The interaction controller now cancels that waiting Inspector request when a new keypress
or pointer press moves focus to another control. Dismissing a Retry notification can
return focus to its opener without a new input. The field request stays active in that
case. Focus delivery by the controller itself, canvas focus and requests for Live panel
fields are unchanged. The existing naming retry has its own cancellation path.

The browser test holds the retried download until the handle has focus, then releases
it. It checks focus both before and after pressing End and compares the resulting
width with the handle's advertised maximum. The ordinary Retry test still checks Label
focus. No controls or shortcuts changed.
