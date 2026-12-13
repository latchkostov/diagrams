## Find the first tested traffic overload

In **Live → Inputs & capacity → What if**, choose **Check traffic limits**.
The check starts at your current traffic multiplier and tries higher slider
settings through 10×. It keeps the current replica counts and leaves playback,
your inputs and any pinned comparison alone.

Try the Kafka order pipeline with Black Friday paused. At 1× and 1.25× the
Order service is within capacity. At 1.5× it exceeds capacity. The estimate
uses peak rates. The actual tipping point could fall between settings.

The result names components over capacity and routes being throttled.
Unknown capacities and plans that cannot be assessed are flagged.
Changing the plan clears the result.
