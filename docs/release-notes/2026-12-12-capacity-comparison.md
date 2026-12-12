## Compare estimated utilization as you change inputs

In Live, open **Inputs & capacity** and choose **Pin busiest** under **What if**.
The panel pins the busiest component with a usable estimate. Its original
and current estimates stay side by side,
even if a different component becomes the bottleneck. The estimates use the
current plan, including ready replicas and outages. They can change during playback.

Try it with the **Black Friday** simulation in the Kafka order pipeline. Pause
at the start, pin Order service at 78%, then choose the **Black Friday** preset.
The estimate rises to 391%. Increase Order service from 12 to 13 replicas and
it drops to 361%, even as Inventory takes the lead.

**Reset** restores your inputs and keeps the comparison. **Clear comparison**
leaves your inputs alone. Closing the panel or switching simulations clears the pin.
