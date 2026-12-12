## Quick-add spacing at fractional zoom

The placement code expects a 20 px button separated from the card by 16 px.
Its centre should sit 26 px from the middle of the adjacent side. At 93.75%
zoom the style used 92% for both dimensions. In Chromium the centre landed
26.49 px away, outside the 26.25 px snap radius. The right dot did not light
up during the drag.

The button now uses the exact scale for size and position. The zoom gesture
still uses the existing stepped updates while moving. The shadow, border,
side selection and snap radius are unchanged.

The browser test fits the same three cards into an 890 px pane and zooms out
once. It measures the centre offset, checks the highlight before release,
checks both saved ends and undoes the connection in one step. The original
viewport case runs separately.
