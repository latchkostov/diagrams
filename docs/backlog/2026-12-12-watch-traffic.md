## Traffic toggles during a Watch Together rewind

A controller-level review found a possible mismatch when the host toggles source traffic
during a saved simulation and rewinds past the toggle. The host keeps the current switch
while the guest can lose its command. Verify whether the controls allow this sequence
and reproduce with the real room protocol before changing replay. Compare state digests
for a guest already watching and one joining after the rewind, with and without a
checkpoint. Traffic affects simulation history and needs separate treatment from playback
speed and the play button.
