## A paused caller must resume before it can answer

If a reply arrives during a pause, the service can still finish the request when it resumes.
During the pause, the service holds queued calls, cache fills and replies to waiting readers.
It spends no retry budget on new failures. The cache times a fetch from when it starts.
If it goes down first, its caller sees an outage and can retry. A successful reply from a dependency
still counts as a success for that dependency.
