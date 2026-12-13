## Import endpoints on one API

**Placement.** The action lives in the selected API’s Simulation section in
Edit, alongside its capacity settings. The canvas and Live controls stay
unchanged. On gateways, **Import OpenAPI** in the routing section still
creates forwarding rules. **Import endpoints from OpenAPI** adds operations
the selected node can receive. It needs no outgoing connection.

**Preview.** Choose a local JSON or YAML file and select operations by method
and path. Nothing starts selected. Bulk selection stops at the remaining room
on the API. A duplicate, a full list or an unsupported entry gets an explanation.
Cancel and Escape discard the preview. Apply returns focus to the opener.
One Undo removes the batch, and Redo restores the same IDs.

**Identity and behaviour.** Methods and paths identify duplicates. Parameter
names may change, while case, trailing slashes and distinct methods matter.
A new entry gets a fresh ID, skipping even dangling IDs on incoming connections.
The operation ID helps identify entries in the preview. It never assigns
behaviour, changes a route, or binds a Request. Existing measurements stay
intact. Choose **Target endpoint** separately to change a Request.

**Limits.** Import requires planning P3 or later and a managed API that can
receive requests. Saved runs that replace its endpoint list block the import.
A document change invalidates an open preview. The API can hold 500 endpoints.
The [existing readers](2026-12-12-openapi-yaml.md) accept local files up to
5 MiB, 500 operations and 4,000 path and operation fields. The shared preview
accepts paths up to 200 characters. It skips references, omits server base
paths and generates no traffic.

**Walkthrough.** Use [Sale day](../EXAMPLES.md#sale-day) to import a status
check and cancellation alongside the existing stock reservation. To start
with a smaller diagram, open the **Choose a target endpoint** Lab preset
in the editor and select Catalog.
