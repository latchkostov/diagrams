## Item lookups for menus and inspectors

The editor uses the latest committed canvas data for individual items. A new node or edge array
invalidates its own index. The editor projects a fresh record for each request using the same
conversion as saving. Coordinate rounding, shape dimensions and removal of deleted boundary
references follow the same rules. No new controls or file fields.

On a synthetic diagram with 1,500 cards and 1,499 edges, looking up 100 cards and 100 edges
previously read 600,000 positions and 299,800 edge sources. The regression test limits the new
path to 200 position reads and 100 source reads, plus one pass over IDs per collection.
These are property access counts for the editor API. They do not measure total menu latency.
