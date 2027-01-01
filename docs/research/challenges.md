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

A second group, **On call**, asks for the cause and not for a fix: [on-call-practice.md](on-call-practice.md).

Each was tried in the engine first. Two ideas were dropped because the engine can't show them: **duplicates after
redelivery** (messages have no identity a consumer could check) and a **hot partition** (messages have no keys). Idle
trackers takes the hot partition's place.

## Decisions

- **Only the goals decide.** There's no list of accepted answers.
- **Goals judge what the customer got.** Two goals are about a part instead: how many requests wait at News API, and how
  many it's asked in the whole run, at every copy of it together. The flood is the problem: a pool that hides the pile
  in front of News API still sends it hundreds of requests. The limit is 30; answers that share one request need 1 to 5,
  a small group of readers asking at a time 16, and the ones that only spread the flood out 64 and more.
  - **Nobody served is never a pass.** No errors, no fallbacks and a short line all hold when requests hang before they get
    anywhere: behind a service that lets through a few at a time, or between two services that wait for each other. So
    each challenge counts who did get an answer, and a time that was never measured isn't a fast one. All sensible
    designs serve 1,000 of 1,000 visitors and at least 9,820 of 10,000 readers; the limits are 990 and 9,500.
  - _Different_ orders, mails and positions are counted, each once, however many copies or repeats arrive.
  - What a person gets is measured where the person is. An answer made up by a fallback, by any part on the way, isn't an
    answer from the part that knows.
  - A copy of a broken part breaks too, at the same moment, and a release empties every cache. **What can't change** says
    so. Otherwise a spare that happens to stay up would solve an outage.
  - A checkout counts as paid only if Payments was asked and answered. "Pay later", through a queue, is a fair design in
    life, but it's a different promise to the shopper than the one in this problem, so it doesn't pass and says why.
- **A book of answers keeps that honest** (`src/challenges/answers.fixture.ts`, for the tests only, not in the app).
  Every challenge brings at least five fixes that are right and five that are wrong, each wrong one with the goal that
  has to catch it. They're the fixes people try in good faith, and every trick a reviewer found. The aim isn't to foresee
  every possible diagram: it's that a plausible wrong fix fails with a sentence that says why. Nor is it to forbid what works: a cache that keeps
  reviews for an hour outlasts the slow spell, so it's a right answer. One that expires during the spell isn't.
- **The puzzle stays a puzzle because the test puts the facts back.** Facts: how much traffic comes, how long each part
  takes, how often it fails, how much one instance does at once, how long the network takes, and the test itself. Yours:
  which parts there are and how they're connected, how many replicas, partitions, queue and delivery settings, caching,
  timeouts, retries, breakers and fallbacks. Addresses, shared quotas and allocations that a file brings along go too.
  It's an allow list, so a setting added to the app later is a fact until
  someone decides otherwise. A copy of a part has that part's facts, and a new part of any other kind works at its normal
  speed.
- **A locked thing says so when it's changed, not before.** The card names what you changed and offers to put it back.
  The test puts it back anyway, on the canvas, as one step you can undo. So the diagram you see is the one that was
  tested, and Live plays the same one. Nothing in the inspector is disabled: it's the real editor.
- **Shortcuts are caught by the drawing, not by the numbers.** Each challenge says which part the work must pass through
  and who must still ask whom. Who waits for whom is the engine's own rule (`src/sim/topology.ts`), not a copy of it: a
  database, or a Redis without cache rules, answers by itself and asks nobody, whatever is drawn behind it. The panel
  says that, and adds the part about cache rules only for something that can cache. A gateway sends each request one way, so each of its ways has to ask. "Some orders reach Orders without going through Packers" is a better answer than a
  pass that isn't one.
- **The app names the trouble, and doesn't fix it.** Live, Checks and the inspector's estimate normally offer the answer
  as a button, in Edit as in Live, with a sentence that says what it does. In a challenge neither is there, and what's wrong still is. A hint
  says that Checks and **What breaks first?** work here.
- **The budget is replicas**: copies of a service, the word the inspector uses. Queues, databases and caches aren't counted. Autoscaling stays off:
  it needs to know the CPU the work takes, which would be a second say in how fast a part is. Money was the other option (monthly use at made-up prices), but a price per hour times the replicas is the same
  number with an invention in front of it, and the monthly estimate counts steady traffic while every challenge is about
  a bad minute.
- **The same answer everywhere.** A test plays three fixed seeds in the worker behind **Run simulations**, and a goal
  holds only if it holds in all three. The engine's clock doesn't depend on the computer. Limits sit well away from what any
  sensible design reaches; the tests check the distance on eight seeds.
- **Progress stays on this device**, and so does an unfinished attempt: leaving and coming back finds your changes.
  **Start over** drops them. A private attempt isn't kept, nor is one from before it was made private, and it stays
  private until you leave: **Undo** can bring its contents back after **Start over**. **Reset progress**, **Everything**,
  in Tutorials forgets challenges too.
- **Your own diagram isn't touched.** A challenge uses the tutorials' sandbox and their address
  (`?tutorial=challenge-<id>`), so leaving, Back and "nothing here is saved to your diagrams" work as they do there.
- **Sharing.** Copy a link to the challenge, or share your solution as an ordinary diagram with the usual dialog.
  A solution's link says nothing about the challenge, and opens in any version of the app. **Edit together** isn't
  offered in a sandbox: the room would outlive the diagram it's about.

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
