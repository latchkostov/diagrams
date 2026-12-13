## OpenAPI gateway rules from YAML

The gateway Inspector has one **Import OpenAPI** button for JSON and YAML.
Choose a file ending in `.yaml` or `.yml` for YAML, in any combination of
upper and lower case. Other filenames use strict JSON. A syntax error leaves
the dialog open to choose a replacement file. The file extension determines
the reader so a broken JSON file cannot silently change meaning.

Both readers use the [same preview and ordering rules](2026-12-12-openapi-gateway.md).
The operation ID can supply a label. Paths omit server prefixes. The importer
never opens a server, follows a reference or generates traffic.

### Try it

Open `?view=lab&preset=openapi-gateway` in the editor. Select Gateway, import
the sample below as `orders.yaml`, pick **POST /orders** and choose Orders.
The mobile app already sends this traffic. Undo removes the new rule.

```yaml
openapi: 3.1.0
info:
  title: Orders
  version: "1"
paths:
  /orders:
    post:
      operationId: createOrder
      responses:
        "201":
          description: Created
```

### Work and failure handling

The YAML worker starts only for YAML files. The dialog still checks 5 MiB
before reading, cancels a superseded worker and stops a stalled read after
15 seconds. A single document must have unique string keys. Custom tags and
multiple documents are rejected. Merge keys do not expand.

Before building a tree, the worker limits the input to two million tokens,
2,000 alias references and 48 nested flow collections. A set of decoded keys
per mapping catches duplicates before conversion, including quoted keys that
name the same field. The parser keeps its alias expansion limit of 100.
Both the syntax tree and converted values have a 200,000-value limit and a
48-level depth limit. Repeated aliases count again in the converted graph.
The existing route preview then checks its own limits.

The infrastructure reader shares the value and depth guard. It keeps its
multi-document behavior and alias settings. The guard now charges children
before queuing them, so an input exceeding both bounds may report the value
limit before the depth limit.
