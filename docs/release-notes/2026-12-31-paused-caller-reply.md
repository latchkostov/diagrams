## A paused caller must resume before it can answer

If a reply arrives during a pause, the service can still finish the request when it resumes.
Queued calls, retries, cache fills and replies to waiting readers also wait for the service to resume.
If it goes down first, its caller sees an outage and can retry. A successful reply from a dependency
still counts as a success for that dependency.
