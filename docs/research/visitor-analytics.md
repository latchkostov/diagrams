# Visitor counts: how many people, from which countries

31 December 2026. The owner wants to know how many people use livediagrams.dev and from which countries, and chose Vercel Web
Analytics, without cookies, with only the page path, and with the privacy page and a short in-app notice first. This note
says what that product does, what we let it have, and what is still the owner's to decide. **It isn't legal advice.**

Nothing is counted until the owner has approved this, switched it on in Vercel and set a build variable
([steps](#switching-it-on)).

## What is sent

One request per load of the app, after the line has been closed or readable for 20 seconds. Captured from a production build of this branch
with Vercel's own script (version 0.1.3, fetched 31 December 2026), while a shared diagram was open at
`/?utm_source=x#d=…`:

```http
POST https://www.livediagrams.dev/_vercel/insights/view
Content-Type: application/json
Origin: https://www.livediagrams.dev
User-Agent: Mozilla/5.0 (Macintosh; …) Chrome/…

{"o":"https://www.livediagrams.dev/","sv":"0.1.3","r":""}
```

`o` is the address, `sv` the script's version, `r` the referrer, always empty. There is no `Referer` header. Three `GET`s come before it: our
`/visit-count.html` and `/visit-count.js`, and Vercel's `/_vercel/insights/script.js`. Vercel sees the IP address and the
usual headers, as it does for every file of the site.

## How it works, and why this way

- **The address is a constant, not a cleaned-up one.** Only `/` and `/index.html` count, and both go out as
  `https://www.livediagrams.dev/` (`src/visits/rules.ts`). Every other path isn't sent. Custom events are dropped.
- **Vercel's script runs in a hidden frame of its own**, `/visit-count.html`, not in the app's page. The documented
  `beforeSend` hook alone wasn't enough, for two reasons found by reading the script:
  - it sends `document.referrer`, and `beforeSend` can change only the address. A link clicked in a company wiki could
    have given away that wiki's page;
  - its request is same-origin, so the browser adds a `Referer` header with the page's whole address, query included
    (`?example=…&sim=…`).

  The frame's address never changes and its referrer is empty, so neither is there to read. The frame goes
  as soon as the count is sent, when a Private diagram opens or the open one becomes Private, and after 30 seconds at most.

- **The frame answers only to the app.** An embed (`?embed`) may be framed by any site, and that rule covered every path of this
  one: another site could have framed `/visit-count.html?embed=1` and counted people who were never told, with its own address.
  The page now has headers of its own, the same with and without `?embed`
  (`default-src 'none'; script-src 'self'; connect-src 'self'; frame-ancestors 'self'`, `Referrer-Policy: no-referrer`). Its script
  also refuses unless the app's own page frames it, its address has nothing added, the referrer is empty and the person was told.
- **Time counts only while the line can be read.** Four times a second the page is asked what is on top at each line of its words and
  each of its controls. Anything in front stops the clock: a dialog, the phone's Inspector sheet, a drawer, another tab. So does
  whatever a phone's keyboard or zooming in leaves off the screen. The line shows only in the stencil gallery and in plain editing, never in Live.
- **One decision.** `visitState()` in `src/visits/choice.ts` says whether a visit may be counted. The app, the count, the counting page and the
  switch all ask it, so what is counted and what the switch shows can't differ. Storage that is full or read-only turns counting off, also
  for somebody told earlier, because they couldn't turn it off. Turning it off always holds on that page, stored or not.
- **What the frame is not.** It has our origin, so a script that set out to could still reach the app's page through
  `window.parent`. Vercel's doesn't, and Vercel already serves every script of this site. A sandboxed frame would close that,
  but its requests come from the origin `null`, and Vercel's endpoint doesn't answer those: a preflight to
  `vercel.com/_vercel/insights/view` came back without `Access-Control-Allow-Origin`.
- **Not while a Private diagram is open.** No outside script runs beside one ([privacy audit](../PRIVACY-AUDIT.md),
  finding 3), so nothing is counted while it is.
- **The plain path, not the one that gets past ad blockers.** Vercel also serves the script from a random path so that
  blockers miss it. Somebody who blocks analytics has answered the question.
- **No change to the app's Content-Security-Policy**: script, frame and request are all `'self'`, and nothing is inline.

## Where it's off

| Where                                           | How                                                                                                                                                                                                                                 |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Self-hosted builds, on Vercel too               | Not in the build. It needs `VERCEL_ENV=production` and `VISITOR_COUNTS=1`; `build:internal`, `package:offline` and the container build clear both. The build fails if it finds the modules, or a mention in any file, zips included |
| Previews, development, unit tests               | Not in the build                                                                                                                                                                                                                    |
| The e2e build, or this build at another address | Does nothing unless the address is livediagrams.dev's                                                                                                                                                                               |
| Confluence, Data Center, Interactive HTML       | Their own bundles, or a self-hosted build. Each viewer build has the same check, also when the app around it counts                                                                                                                 |
| Embeds, and the app in any frame                | Checked before anything loads                                                                                                                                                                                                       |
| Do Not Track, Global Privacy Control            | No line, no script, no request, and none of this code downloaded; the switch says why                                                                                                                                               |
| Turned off by the person                        | The same. Kept as `diagrams.visits.v1` = `off`                                                                                                                                                                                      |
| Storage blocked or full                         | Nothing is asked or counted, since a choice couldn't be kept; the switch is off and says why                                                                                                                                        |

Two traces remain in a self-hosted build: the translated words of the line and the switch, in the language files. No code
reads them. **The one switch in code** is `VISITOR_COUNTS` in `scripts/visitor-counts.ts`: `false` removes all of it from
every build.

Tests: `src/visits/*.test.ts`, and `tests/e2e/visitor-counts.spec.ts`, which serves the production build at the real
address, plays a script that sends all its page can read, and compares every counting request with the exact list above.

## What Vercel says

Read on 31 December 2026; the date is each page's own.

**What it collects** ([privacy](https://vercel.com/docs/analytics/privacy-policy), 29 October 2026): "The following
information may be stored with every data point": event timestamp, URL, dynamic path, referrer, filtered query parameters,
geolocation (its example is "US, California, San Francisco"), device OS and version, browser and version, device type,
script version. It is recorded "without it being tied to or associated with any individual, customer, or IP address". So
Vercel keeps region and city too, not only the country; we can't turn that down from here.

**How it counts people** ([overview](https://vercel.com/docs/analytics), 18 November 2026): "visitors are identified by a hash
created from the incoming request", and "The generated hash is valid for a single day, at which point it is automatically
reset." Somebody who comes on five days is therefore five visitors over a week: the daily number is the one to trust. The
documentation doesn't say what goes into the hash. Bots are left out by their user agent.

**Changing or dropping an event** ([package](https://vercel.com/docs/analytics/package), 26 June 2026): "Returning `null` will
ignore the event and no data will be sent."

**Cost and limits** ([pricing](https://vercel.com/docs/analytics/limits-and-pricing), 25 August 2026). One app load is one event.

| Plan                    | Included                                   | Beyond that                                                                                                                     | Looking back |
| ----------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Hobby                   | 50,000 events a month, across all projects | "Vercel continues to collect events for 3 days. Collection then pauses for 7 days". "You will not pay for any additional usage" | 1 month      |
| Pro                     | None                                       | $0.03 per 1,000 events                                                                                                          | 12 months    |
| Pro with Analytics Plus | $10 a month per team more                  |                                                                                                                                 | 24 months    |

"While only the reporting window is guaranteed to be stored, Vercel may store your data for longer periods". Separately,
Vercel's [terms](https://vercel.com/legal/terms) allow Hobby for "your personal or non-commercial use" only.

**Switching on** ([quickstart](https://vercel.com/docs/analytics/quickstart), 16 December 2026): enabling adds the routes
"after your next deployment". The documentation says nothing about Do Not Track, Content-Security-Policy, or where the data is
stored.

## Open questions for the owner

1. **The promise on the privacy page: your decision.** Until now it said "We'll never start using data in a new way without asking
   you first." A line that tells people isn't asking. See [the two ways](#the-promise-telling-or-asking).
2. **EU rules on what is stored in the browser.** Article 5(3) of the
   [ePrivacy Directive](https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:02002L0058-20091219) asks for consent to
   store or read information on somebody's device, unless it is "strictly necessary" for a service they "explicitly
   requested". It covers local storage, not only cookies. We store one word.
   - **"off"** is kept because the person pressed Turn off. The EU regulators'
     [Opinion 04/2012](https://ec.europa.eu/justice/article-29/documentation/opinion-recommendation/files/2012/wp194_en.pdf) (3.6)
     exempts a remembered preference when "the user has explicitly requested the service to remember a certain piece of
     information, for example, by clicking on a button". That seems to fit.
   - **"told"** is weaker: most people will ignore the line, and the word is then written after 20 seconds without their asking
     for it. Writing it only when somebody presses × would be stricter, and would show the line again to everybody who doesn't.
3. **EU rules on the counting itself.** Having no cookies may not settle it. The EDPB's
   [Guidelines 2/2023](https://www.edpb.europa.eu/system/files/documents/2024-10/edpb_guidelines_202302_technical_scope_art_53_eprivacydirective_v2_en_0.pdf)
   (3.3) say Article 5(3) "could apply" to solutions that rely on the IP address alone, and add that this "does not
   systematically mean that consent needs to be collected". Vercel's daily hash is made from the request. Opinion 04/2012 (4.3)
   finds first-party analytics cookies not exempt but "not likely to create a privacy risk" with clear information and an easy
   way out. France's [CNIL](https://www.cnil.fr/en/sheet-ndeg16-use-analytics-your-websites-and-applications) exempts some
   audience measurement on conditions, among them informing people, letting them object and using the data for nothing
   else, and warns that most large offerings don't qualify. Countries differ. If this matters for the site, it needs somebody who
   practises this law.
4. **City and region.** Vercel stores them though only the country is wanted. The privacy page and the line say "rough location".
5. **The other pages** (privacy, terms, Confluence, skill) aren't counted: they can't show the line. Worth it later?
6. **Which Vercel plan the site is on** decides the cost and the months in the privacy page's "For how long".

## The promise: telling or asking

**This is the owner's decision. The wording in this branch is only a proposal.**

|                                         | A. Tell first (built)                                                                                    | B. Ask first                                                                             |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| The privacy page's last section         | Changes to "We'll never start using data in a new way without telling you first, in the app." (proposed) | Keeps "without asking you first"                                                         |
| The line                                | **Privacy · Turn off · ×**. Counted on ×, or after 20 seconds in view                                    | **Privacy · Allow · No thanks**. Counted only after **Allow**                            |
| Who is counted                          | Everybody who doesn't turn it off                                                                        | Only people who press Allow. Probably few; the country shares may not match all visitors |
| The promise made to people already here | Broken unless they see being told as enough                                                              | Kept                                                                                     |
| Open questions 2 and 3                  | Stay open                                                                                                | Mostly answered: this is the consent Article 5(3) asks for. Still not legal advice       |

What B would take, on top of this branch: the × and the 20 seconds go, **Allow** and **No thanks** come (two texts in 38 languages,
and the line's last sentence changes), "told" becomes "allowed", and **Count my visits** starts unticked and can be ticked at any time. The
frame, the headers, the build checks and every "off" case stay as they are. The browser tests of the line need changing. It is
easier before the first release than after: people counted under A never said yes.

## Switching it on

The order matters: enable first, so the first build that counts finds Vercel's routes.

1. Approve this branch, with a choice between telling and asking, and the answers to questions 2 and 3.
2. Vercel dashboard ▸ **Analytics** in the sidebar ▸ select the site's project ▸ **Enable**.
3. The project's **Settings ▸ Environment Variables**: add `VISITOR_COUNTS` = `1`, for **Production** only. Check there too that
   **Enable access to System Environment Variables** is ticked; the build needs `VERCEL_ENV`.
4. Set the privacy page's effective date (`privacy-effective` in `public/privacy.html`, and its hash in
   `src/static/pages.build.test.ts`) to the day of the switch-on, and merge. Merging deploys.
5. Open www.livediagrams.dev in a private window without an ad blocker. The line shows after a few seconds. Press × and
   look in DevTools ▸ Network for `view`, answered with 200. The visit appears under Analytics soon after.

**Off again:** delete `VISITOR_COUNTS` (or set `VISITOR_COUNTS` to `false` in `scripts/visitor-counts.ts`) and redeploy. Then
take the section out of the privacy page.
