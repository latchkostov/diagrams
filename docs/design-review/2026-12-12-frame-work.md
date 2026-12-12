## Focus, Overview and boundary membership

The camera follows React Flow’s child index through nested boundaries. It fits the same visible
members and leaves hidden and unrelated nodes out. The detail layer no longer builds a second
index that nothing reads. Boundary controls, Escape and the existing keyboard shortcuts remain
unchanged.

A wide-boundary test with 512 siblings, a nested boundary and hidden and unrelated cards
recorded 1,544 parent-ID reads before this change and zero afterward. The camera still reads
node bounds. This measures avoided work during focus, not end-to-end latency.

The frame tests exercise 64 and 512 off-pane neighbors and grow the number of selected edge
labels from 63 to 511. Browser tests check eight screen pixels between fan lanes at two zooms,
the original port positions and changes in traffic ranking after Overview settles. Narrated
connections stay visible as traffic shifts, without remeasuring routes.
