# Challenges: the plan

Roadmap feature 9. A system with a problem and a goal. You fix it with the real editor, a test decides, a link shares it.

## What people get

**Tutorials** gets a last section, **Challenges**: six broken systems, from easy to hard. Opening one shows the diagram,
the problem in two sentences and the goals. **Watch it fail** plays the problem in Live. You change the diagram however
you like, then press **Test my fix**. Each goal says whether it holds and, if not, what happened, in numbers. **Watch it**
plays the same run in Live. When every goal holds you read what fixed it and how many replicas it took.

| Challenge             | The lesson                                                 | The obvious fix that doesn't work   |
| --------------------- | ---------------------------------------------------------- | ----------------------------------- |
| After the sale        | A queue saves up work, it doesn't do it                    | A bigger shop, or one more packer   |
| The mail is down      | A call needs the other side to be up; a queue doesn't      | More mail servers, quick retries    |
| Idle trackers         | Each partition of a log has one reader in a group          | More readers                        |
| One slow service      | A slow dependency is worse than a dead one                 | More page servers, a fallback alone |
| Everyone asks again   | A cache that empties sends every waiting reader to the API | A longer lifetime, more API servers |
| The outage that stays | Retries can keep an overload alive after its cause is gone | More payment servers, more attempts |

Each was tried in the engine first. Two ideas were dropped because the engine can't show them: **duplicates after
redelivery** (messages have no identity a consumer could check) and a **hot partition** (messages have no keys). Idle
trackers takes the hot partition's place.

## Decisions

- **Only the goals decide.** There's no list of accepted answers. The known solutions and known wrong fixes are data for
  the tests, and aren't in the app's bundle.
- **The puzzle stays a puzzle because the test puts the facts back.** Facts: how much traffic comes, how long each part
  takes, how often it fails, how much one instance does at once, how long the network takes, and the test itself. Yours:
  which parts there are and how they're connected, how many replicas, partitions, queue and delivery settings, caching,
  timeouts, retries, breakers and fallbacks. It's an allow list, so a setting added to the app later is a fact until
  someone decides otherwise. A copy of a part has that part's facts, and a new part of any other kind works at its normal
  speed.
- **A locked thing says so when it's changed, not before.** The card names what you changed and offers to put it back.
  The test puts it back anyway, on the canvas, as one step you can undo. So the diagram you see is the one that was
  tested, and Live plays the same one. Nothing in the inspector is disabled: it's the real editor.
- **Shortcuts are caught by the drawing, not by the numbers.** Each challenge says which part the work must pass through
  and who must still ask whom. "Some orders reach Orders without going through Packers" is a better answer than a
  pass that isn't one.
- **Live names the trouble, and doesn't fix it.** Its callout would offer the answer as one button, so in a challenge that
  button isn't there. Checks keeps its fixes: you go there to ask.
- **The budget is replicas**: copies of a service, the word the inspector uses. Queues, databases and caches aren't counted. Autoscaling stays off:
  it needs to know the CPU the work takes, which would be a second say in how fast a part is. Money was the other option (monthly use at made-up prices), but a price per hour times the replicas is the same
  number with an invention in front of it, and the monthly estimate counts steady traffic while every challenge is about
  a bad minute.
- **The same answer everywhere.** A test plays three fixed seeds in the worker behind **Run simulations**, and a goal
  holds only if it holds in all three. The engine's clock doesn't depend on the computer. Limits sit well away from what any
  sensible design reaches; the tests check the distance on eight seeds.
- **Progress stays on this device**, and so does an unfinished attempt: leaving and coming back finds your changes.
  **Start over** drops them.
- **Your own diagram isn't touched.** A challenge uses the tutorials' sandbox and their address
  (`?tutorial=challenge-<id>`), so leaving, Back and "nothing here is saved to your diagrams" work as they do there.
- **Sharing.** Copy a link to the challenge, or share your solution as an ordinary diagram with the usual dialog.
  A solution's link says nothing about the challenge, and opens in any version of the app.

## File format

Nothing new. A challenge is code, not a file.

## Edge cases

- A part the problem needs is deleted: the test doesn't run and says which.
- An edit while the test runs stops it. After an edit, the last result stays readable and says it's from before.
- No worker, or a computer too slow for the time limit: the card says the test couldn't finish. It never says a goal failed.
- An unknown or older challenge link: "There's no challenge called…", with the way out.
- Storage full or blocked: everything works, and isn't remembered.

## Left out

Making your own challenges, a leaderboard, a timer, points, and hints that react to your diagram. A budget in money.
