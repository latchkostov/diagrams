## A manual move while keyboard navigation waits for measurement

A keyboard reveal that is still waiting in `whenSelectionMeasured` has yet to reach the
pane policy. Check whether it can override a later manual pan or zoom that ends below
the readability threshold. Start at 35%, navigate, hold the measurement, then pan or
step to 42% before releasing it. Include Zoom to Selection on a wide selection and an
unselected card drag. Check focus, card visibility, final camera owner and zoom.

The December 12 camera change handles automatic Focus already queued by the pane policy
and reveals arriving at readable destinations. Preserve those cases, the Edit edge
threshold and the ability to bring an obscured keyboard target into view.
