## Endpoint settings in the inspector

### Try it in the Lab

Open **Choose a target endpoint** in the editor. Select **Request** and
choose **POST /items**. In Live, the Catalog rejects every call. Return to
Edit and select **Catalog → Simulation → Edit endpoints**. Choose **POST /items**,
change **Concurrent calls** from 0 to 2 and save. Play again to see successful
calls. Try 100% errors to contrast failures with admission rejections.
The [Sale day example](../EXAMPLES.md#sale-day) shows how the same control
changes the bottleneck under load.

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
