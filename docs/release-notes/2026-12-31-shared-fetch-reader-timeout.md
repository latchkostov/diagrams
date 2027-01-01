## Readers sharing a cache fetch keep their own timeout

A service or read-through cache that joins another caller's fetch now keeps its own origin timeout.
When it expires, that reader uses its own fallback or fails. The fetch can still fill the cache for
everyone else. The waiting count updates as readers join and leave, and changing the number of
requests per dot during a lookup no longer makes misses go negative.
