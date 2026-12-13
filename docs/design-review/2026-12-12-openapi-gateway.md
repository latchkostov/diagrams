## Import selected OpenAPI operations into a gateway

Open **Import OpenAPI JSON** beside Add rule on an existing gateway route table.
The Inspector needs at least one outgoing flow. The action adds no toolbar or
canvas controls. A local file opens a preview with nothing selected and no
destination assumed. The operation ID becomes the editable rule name when provided.
The file itself stays out of the diagram.

Choose individual operations or select a batch. The preview shows how many rules
fit, including the diagram-wide limit shared with saved simulations. Applying the
selection appends ordinary rules in one Undo step. Keyboard focus returns to the
opener. Escape cancels. If an edit invalidates the preview, reopen it against the
new diagram.

### Routing decisions

Existing rules retain their priority and Default keeps its action. Within the
batch, literal paths precede templates so `/orders/latest` can match before
`/orders/{id}`. Templates with fewer parameters come first.
Earlier rules can still win. The preview names an earlier rule
when it covers an operation unconditionally. Move the new row above that rule
to give it priority. Templates match one nonempty segment per parameter.
Changing just the parameter name does not create a distinct match.

The import uses inline methods and paths from OpenAPI 3.0 and 3.1 JSON. It omits
server base paths and skips referenced path items and operations. It never opens
a server or follows a reference. It leaves traffic, endpoints, quotas, latency
and simulation settings alone. YAML and generating sample requests remain open.

A worker reads at most 5 MiB. The preview accepts at most 500 operation entries
including skips, and inspects up to 4,000 fields across paths and path items.
Over-limit files get an error so the user can narrow the file before importing.
Closing the dialog or changing files terminates pending work.

### Try it

Open `?view=lab&preset=openapi-gateway` in the editor. The mobile app already
sends POST requests to `/orders`. Save this sample as `orders.json`, select
Gateway and import the operation to Orders. Run Live to see those requests
reach Orders. Requests for `/search` still reach the 404 default.

```json
{
  "openapi": "3.1.0",
  "info": { "title": "Orders", "version": "1" },
  "paths": {
    "/orders": {
      "post": {
        "operationId": "createOrder",
        "responses": { "201": { "description": "Created" } }
      }
    }
  }
}
```
