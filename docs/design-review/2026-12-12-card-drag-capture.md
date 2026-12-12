## Keep mouse drags on the card

The card body keeps pointer capture while moving one or more cards. It stays mounted as labels
and low-zoom icons change. The browser releases capture on pointer-up or cancellation. React Flow
still moves the selection, and the existing geometry checks still decide where it lands.

A browser test drags from the title, verifies the pointer stays on the body as the selected cards
move, and checks capture is released. The same suite covers middle-button, Space, Live and
presentation pans. Ports, controls, non-draggable content, touch and pen keep their own gestures.
There are no new controls, shortcuts or document fields.
