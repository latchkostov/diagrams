## Roll back a version because it is slow

A new version can fail nothing and still be a bad one. In **Fault → Deploy a new version…**, pick a version that is 2×, 5×
or 10× slower and one more question appears: **Roll back when it takes** more than 1.5×, 2× or 3× as long as the old one.
The card, the event log and the report then say it was rolled back because it was slow, with both times.

- It compares the two versions side by side, so a slow database doesn't get the new version blamed while both run.
- It needs 20 requests to tell. With fewer the rollout goes on, and once it is out the report says there were too few.

## A canary in steps

Under **More settings**, a canary can now grow: 5%, 25%, 50% and then the rest, 10% more each time, or your own list. Each step
is watched before the next, and any of them is undone at once. One step stays the default. A list that doesn't rise says what
one looks like, and nothing is deployed, saved or run until it does.

The dialog says what share the new version really gets. A router can send it exactly 5%. A queue gives every instance the
same, so there one new instance beside three old ones gets 25%, whatever the step says. The card now shows that real share
too.

## A version that never gets ready

**The new version is: Never ready** starts instances that never take a request. It is rolled back after 10 seconds, or later,
or never.

## A report for a deployment made by hand

When a deployment in Free play is over, its report appears where a finished simulation has one: what met the new version,
what failed, when that was noticed, and **Compare strategies**. The run goes on under it. Close it with **×**.

The comparison has a row for the canary in one step when yours had several, says which strategies were undone for being slow,
and counts the callers that gave up waiting when there were any.

## For agents

`set_simulation` takes `rollbackSlower`, `steps`, `neverReady` and `deadlineMs` in a `deploy` fault. `check_diagram` with
`drills: true` returns `because`, both versions' p95 times, and `tooFewToJudge`.

Files that use none of this play exactly as before. An older version of the app leaves out a simulation that uses one of the
new settings and says so.
