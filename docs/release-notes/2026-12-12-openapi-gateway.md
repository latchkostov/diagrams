## Import gateway rules from OpenAPI JSON

Select a gateway with a route table, choose **Import OpenAPI JSON**, then
pick the operations and the connection that should receive them. The new
rules are editable, and Undo removes the batch in one step. Existing rules
keep their order. The preview warns when an earlier rule would match first.

The importer reads local OpenAPI 3.0 and 3.1 JSON files up to 5 MiB.
It uses the paths as written, omits server prefixes and never fetches references.
