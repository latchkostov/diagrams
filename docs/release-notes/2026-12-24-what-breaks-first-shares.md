## More exact shares in What breaks first?

Two kinds of outage were shown with the wrong share of the traffic. A queue that hadn't caught up by the end read about
10 points too low: its last second of messages is now counted too, in the share and in how many are held up. And a slow
server behind a load balancer read lower than a fast one that gets as many messages: they are now equal.
