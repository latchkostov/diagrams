## Project traffic growth

In **Live → Inputs & capacity**, choose **Check traffic limits**. If the
check reaches a higher setting from a positive starting load, open
**Project traffic growth**. Enter a monthly percentage to see how many
whole months of compounded growth would reach or pass that setting.

Try it on the paused Black Friday simulation in the Kafka order pipeline.
Starting at 1×, the first tested overload is 1.5×. At 10% monthly growth
traffic would pass 1.5× in month five. At 25% it would pass it in month two.
The actual limit may fall between settings. Changing this assumption leaves
the diagram and playback untouched.
