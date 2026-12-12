## Pending saves and exports survive diagram navigation

Switching diagrams no longer silently aborts a pending device-file save or HTML export.
The completed file contains the document that started the operation, even when creating
the writable stream or writing its content was still pending when navigation began.

Only pending room admission opts into cancellation on navigation, so a late admission
cannot replace the diagram opened since. Existing import, image-export and recording
lifetime checks remain in force. Output parity goldens are unchanged.
