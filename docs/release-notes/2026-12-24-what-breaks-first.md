## What breaks first?

Checks can now answer "what if this goes down?" for every component. Choose **What breaks first?** under Run
simulations: each component is taken down for 10 seconds in the background, and the outages are listed worst first.

Each one says how much of the traffic didn't arrive, how many messages were lost, which callers were hit, how long
recovery took and which saved expectations no longer hold. Components whose outage loses nothing are named too. Select
a row to find the component, or choose **Play this outage** to watch it in Live. Nothing is added to the diagram unless
you save the simulation there.

It uses the traffic on the diagram, or a saved simulation you pick. Try it on the Outbox and saga checkout example: a
small relay takes all the traffic with it, while the saga itself loses nothing.
