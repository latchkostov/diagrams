## Focus, Overview and boundary membership

The editor represents each boundary as a background node with an absolute position and size.
The camera fits that box directly. A test using the editor’s converter with one boundary and
512 cards measured two complete traversals of the node map before this change and a single
lookup afterward. The same 52-pixel margins remain. Hidden and missing boundaries are ignored.

Frame decoration also skips an unused scan for parent relationships. Tests cover the boundary
control and Escape. These measurements count work in the camera and frame code, without
estimating end-to-end latency.

The frame tests exercise 64 and 512 off-pane neighbors and grow the number of selected edge
labels from 63 to 511. Browser tests check eight screen pixels between fan lanes at two zooms,
the original port positions and changes in traffic ranking after Overview settles. Narrated
connections stay visible as traffic shifts, without remeasuring routes.
