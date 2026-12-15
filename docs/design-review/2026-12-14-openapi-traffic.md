## Sample traffic on a source

### Try it in the Lab

1. Open the **Sample traffic from OpenAPI** Playground diagram in the editor.
   Its Mobile app calls a gateway that routes orders and searches. Select
   **Mobile app → Simulation → Sample traffic from OpenAPI**.
2. Choose [sample-traffic.yaml](../tutorials/sample-traffic.yaml) and select both
   operations. Enter 10 requests per second for **POST /orders**. For the GET,
   replace the template with **/search/blue** and enter 20 requests per second.
   The preview shows 30 requests per second and one reused route.
3. Apply. The first rate receives keyboard focus. Edit the search rate or
   change the address using the existing mix controls. Undo once per edit.
   Undoing the import removes the new search route and restores the original
   source. Redo restores both entries with their original route IDs.
4. In Live, use continuous traffic. The gateway sends the searches to Search
   and splits orders between Orders and its canary. No HTTP calls leave the app.

### Traffic assumptions

The action belongs beside Add route on sources in planning P3-A1 and later.
Live, the top bar and the canvas gain no controls. The
[bounded local readers](2026-12-12-openapi-yaml.md) supply methods and paths.
The user supplies the load and concrete path values. The preview requires a
nonempty segment for every parameter. It omits server prefixes and leaves
the routing table, connections and API endpoint bindings alone.

New mixes use explicit rates in free play. Existing rates stay unchanged.
An existing percentage mix keeps its total rate. For example, allocating
20% to a new operation scales a 20/80 split to 16/64 and adds the new 20.
Saved traffic profiles distribute their own totals over the mix. Saved
overrides remain intact and can still replace the source mix.

### Reimport and limits

A unique plain method and path can reuse a route's ID, colour and marker.
Existing routes with host, query or header conditions stay separate.
An ambiguous address or a repeated entry needs a correction before Apply.
The preview counts the source's 64 entries, the diagram's 500 routes and
its 4,096 mix entries including overrides. If the document changes before
Apply, reopen the preview. Cancel or Escape leaves the diagram untouched.
