## A paused caller must resume before it can answer

If a reply arrives during a pause, the service can still finish the request when it resumes.
If the service goes down first, the request fails and its caller can retry. A successful reply
from a dependency still counts as a success for that dependency.
