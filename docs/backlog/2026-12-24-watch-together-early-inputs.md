## Watch together drifts after two Inputs changes at free play's start

In free play, a host that changes a source's rate in Inputs, plays one frame and changes it again shares a run whose
followers don't match it: the first digest differs, and after the rebuild differs again, so they stop following. It needs
no scaling: two nodes joined by one call, the source's rate set to 20 and then 22, show it with a `LiveDriver` and a
`LiveFollower` (`src/collab/room/liveShare.test.ts` has the helpers). One change, or changes further apart in the Kafka
example, follow fine.
