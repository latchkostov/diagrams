## Tune individual API endpoints

In Edit, select a managed API and open **Simulation → Edit endpoints**.
Create an endpoint or adjust one you imported. Give it a duration, error
percentage, concurrent call limit or local rate. Leave the duration or error
percentage blank to use the API default. A zero concurrency limit refuses
every call.

Changing the method or path keeps connected requests attached. Retarget
those requests before removing their endpoint. Undo restores the previous
settings in one step. Try the [Sale day walkthrough](../EXAMPLES.md#sale-day)
or [use one OpenAPI file for both sides of a call](../design-review/2026-12-14-endpoint-settings.md#use-one-openapi-file-for-both-sides-of-a-call).
