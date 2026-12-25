## What if the new version is bad?

Right-click a service, function or worker in Live and choose **Fault → Deploy a new version…**. Pick how it goes out:
rolling, canary, blue-green or all at once. Pick what it is like: as fast as the old one or slower, and how many of its
requests fail. Then watch what it does to the rest of the system.

- The card shows both versions side by side, with a dot for each instance, the new version's share of requests and
  how many of those fail.
- Capacity is what is really there. Instances being replaced take no work, and all at once leaves a gap.
- If too many requests fail while it is watched, the new version is rolled back. **Roll back** in the menu, or in the
  warning, does it by hand.

**Deployment** is also a drill in a simulation's timeline, saved with it. A finished run starts with the result, like
"Rolled back after 8 s: 15 requests failed at Checkout". The drill report says how many requests met the new version, how
many failed, when that was noticed and when the old version was back. **Compare strategies** plays the same run again with every other strategy and puts them in a table.

Times are simulated and short. Real rollouts usually watch for minutes.

## An example: a release that goes wrong

**Browse examples → Reliability → A release that goes wrong** sends a bad checkout to a tenth of the shoppers, then to
everyone. The canary costs 15 orders. All at once costs 514.

## Agents can deploy too

`set_simulation` takes a `deploy` fault, `describe_diagram` shows it, and `check_diagram` with `drills: true` returns what
met the new version and what failed.

A version of the app from before this one still opens these files. It leaves out the simulations that have a deployment
and says so.
