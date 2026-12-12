## Connection style changes at low zoom

On the Black Friday diagram at 40% zoom, switching from Orthogonal to Straight and back
previously replaced all 60 compact cards on each switch. A Chromium observer recorded 60
full-size titles followed by 60 compact titles per switch. The updated drawing retained all
60 original title elements in both directions, including cards outside the viewport.

The browser regression checks all 73 visible paths against their click targets and verifies
that Orthogonal restores the original routes. The previous code fails the identity assertion.
The test counts DOM changes and makes no timing claim.

The style change uses the existing frame scheduler. Changes to captions, direction or dependency
visibility still reset the drawing. Captures still use full-size cards, and the latest selected
style takes effect when the capture ends. There are no new controls or shortcuts.
