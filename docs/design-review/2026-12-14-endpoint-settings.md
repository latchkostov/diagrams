## Endpoint settings in the inspector

### Try it in the Lab

Open **Choose a target endpoint** in the editor. Select **Request** and
choose **POST /items**. In Live, the Catalog rejects every call. Return to
Edit and select **Catalog → Simulation → Edit endpoints**. Choose **POST /items**,
change **Concurrent calls** from 0 to 2 and save. Play again to see successful
calls. Try 100% errors to contrast failures with admission rejections.
The [Sale day example](../EXAMPLES.md#sale-day) shows how the same control
changes the bottleneck under load.

### Use one OpenAPI file for both sides of a call

1. Start with a fresh **Sample traffic from OpenAPI** Lab diagram and open
   it in the editor. Save [sample-traffic.yaml](../tutorials/sample-traffic.yaml).
2. Select **Mobile app → Simulation → Sample traffic from OpenAPI**. Load
   the file and select only **GET /search/{sku}**. Enter **/search/blue** and
   **20** requests per second. Apply.
3. Select **Gateway → Simulation → Import endpoints from OpenAPI**. Choose
   the same file and the same GET operation. Add it. The source now sends a
   concrete address and the gateway has a reusable endpoint definition.
4. Select **Calls → Target endpoint → GET /search/{sku}**. This choice applies
   to the whole connection, which is why this exercise sends only searches.
   The gateway's existing routing rules still choose the downstream service.
5. Select **Gateway → Simulation → Edit endpoints**. Enter **50** ms for
   mean duration and **0** for concurrent calls. Save and turn on continuous
   traffic in Live. The gateway refuses every call and Search sees no work.
   Return to Edit and raise the limit to **2**. Run continuous traffic again.
   Search now processes about 20 requests per second.

### Editing and feedback

Endpoint settings sit next to import in the existing managed API inspector
in Edit. The canvas, Live controls and top bar stay unchanged. The dialog
loads on demand. The native selector shows the method, path and ID together,
so two existing records with the same address remain distinguishable.
An empty API starts with a new record. With a draft in progress the picker
locks until Save or Discard changes. Escape cancels. Closing restores focus
to Edit endpoints. Validation messages appear in a status region.

### Limits and identity

An empty duration or error field inherits from the API, while an explicit
zero overrides that value. Concurrency and local rate add endpoint limits
alongside API limits. Blank fields remove those endpoint limits. Shared and
custom quotas, request costs and preset assignments stay intact. An implicit
Stripe quota or a full quota list prevents adding another local rate.

Editing an address preserves its opaque ID. A connected endpoint displays
a connection count and cannot be removed. Unused endpoints require confirmation.
New records avoid dangling connection IDs and equivalent method and template
pairs. The existing 500 endpoint limit applies. A document change invalidates
an open draft. Saved runs with their own endpoint lists block editing so the
dialog never changes just one of several conflicting lists.
