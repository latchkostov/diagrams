## Two deployments at once are reported as you saw them

In Free play, deploying a second component within moments of the first could give the first one's report a different ending
from what happened on screen: the second one's slow version stayed out instead of being rolled back. The report and **Compare
strategies** now play both just as they went.

## Correct a guess in an import, and its connections follow

Terraform, Kubernetes and Compose files often say that two things are connected, not how. The importer then goes by what they
are: something that connects to a Key Vault reads a secret. Such a connection is now marked as the importer's reading. If
a component was taken for the wrong thing, change its stencil (in the Import report or on the canvas) and the connection becomes
what fits, such as a Request that carries traffic in Live. What the file states itself, such as a `configMapRef` or
`depends_on`, stays as it is. Compare shows such a connection as chosen by the app.
