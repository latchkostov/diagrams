## Shared cache waits

The existing timeout and fallback settings apply when a reader joins a fetch. The reading service
reports its degraded answer or failure. The origin connection still shows just the actual fetch,
so sharing a fetch cannot inflate its attempts or fallback percentage. No controls change.
