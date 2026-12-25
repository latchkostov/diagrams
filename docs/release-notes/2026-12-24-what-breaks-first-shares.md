## More exact shares in What breaks first?

Two kinds of outage were shown with the wrong share of the traffic. A queue that hadn't caught up by the end read about
10 points too low: every message still waiting there is now counted, less what waits there normally. And a slow server
behind a load balancer read lower than a fast one that gets as many messages: they are now equal, also when the slow one
takes longer than the run.

When messages already come in faster than they're handled with nothing down, the card now says that its percentages are
rough.
