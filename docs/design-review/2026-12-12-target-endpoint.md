## Picking an existing endpoint on one Request

The Inspector groups **Target endpoint** with **Relationship**. The choice
belongs to the connection, so the canvas and the node palette gain no controls.
The field appears only when a supported Request has endpoints to choose from
or a missing reference to repair. With no declared endpoints,
the custom property editor stays available for typing an ID in advance.

**Whole node** removes the reference. Endpoint IDs are opaque, including
IDs that look like menu commands. Method and path follow the file order.
Repeated labels show the underlying ID. A missing choice stays visible
and cannot be selected again. Nothing changes until a user makes a choice.
The editor checks the destination and endpoint list again before writing.

Above twelve endpoints a filter matches method, path and ID. The list shows
up to 50 endpoints per page and announces the matching range. Paging and
filtering preserve the selected value. The menu uses the same keyboard and
focus handling as Relationship.

This edits the base diagram. The field is unavailable when a saved simulation
replaces the target’s endpoints in setup or on its timeline. Slow motion and
unsaved simulation drafts block writes. The editor keeps the existing file
format, admission rules and simulation overrides.

The [Lab walkthrough](../release-notes/2026-12-12-target-endpoint.md)
pairs two operations on the same path so the concurrency difference is
visible in Live.
