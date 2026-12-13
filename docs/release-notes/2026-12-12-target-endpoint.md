## Choose the endpoint a Request calls

Select one **Request** connection to a node with endpoints. In the Inspector,
open **Target endpoint** under **Relationship**. Choose a method and path,
or **Whole node** to clear the choice. Each change has its own Undo step.
If a saved endpoint disappears, **Missing endpoint** keeps its ID visible
until you choose a replacement or clear it.

Try **Choose a target endpoint** in the Lab. Open it in the editor,
select the Request and choose **GET /items**. Watch the Catalog process
calls in Live. Change the target to **POST /items** and run again. That
endpoint allows zero simultaneous calls, so the Catalog rejects them.
Switch back to **Whole node** to use the Catalog’s default limits.

This control uses existing endpoint definitions on supported Requests in
P3 and later diagrams. Broker deliveries retain the custom property editor.
Importing an OpenAPI route table does not create those definitions.
