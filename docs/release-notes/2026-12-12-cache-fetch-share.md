## Less repeated work in cache estimates

When a cache combines simultaneous misses into one fetch, the capacity planner
can reuse its fetch estimate while the rest of the diagram settles. A change
in traffic, fetch time or available tracking slots triggers a fresh calculation.
