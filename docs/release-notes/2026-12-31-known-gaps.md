## Two deployments at once are reported as you saw them

In Free play, deploying a second component within moments of the first could give the first one's report a different ending
from what happened on screen: the second one's slow version stayed out instead of being rolled back. The report and **Compare
strategies** now play both just as they went.

## Correct a guess in an import, and its connections follow

Terraform, Kubernetes and Compose files, and exported traces, often say that two things are connected, not how. The importer then goes by what they
are: something that connects to a Key Vault reads a secret. Such a connection is now marked as the importer's reading. If
a component was taken for the wrong thing, change its stencil (in the Import report or on the canvas) and the connection becomes
what fits, such as a Request that carries traffic in Live. What the file states itself, such as a `configMapRef`, `depends_on`
or the role a function runs as, stays as it is. Compare shows such a connection as chosen by the app.

## A cache's origin is where it fetches from

When a cache or a sender also had a dotted relationship, such as Secret, Live and the inspector could count it as a call: a
cache's origin read "Origin, Vault", its fetches were left out of the origin's details, and a one-click cache fix could be judged by
the wrong component. Only connections that carry traffic count now.
