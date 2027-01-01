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

## The drill report has what you broke yourself

Take something down, slow it, cut a connection or deploy a version from the **Fault** menu while a saved simulation plays, and the
report at the end of the run has it too: when and for how long, what was lost, which callers it hit and how things
came back. Before, it told only what the timeline did. A deployment made this way has its story and **Compare strategies**.

If a run is too big for that, the report says that what you did by hand is missing.
