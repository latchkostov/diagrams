## Startup size check

`pnpm size` now measures all the JavaScript a first visit downloads (the entry and the chunks `index.html` preloads)
against the 177,000 B gzip budget the bundle benchmark already used. It used to measure only the entry file. The
bundler has since moved the entry's code into shared chunks, leaving a 0.4 kB file, so that check could no longer fail.
Both checks now read one number, in `scripts/startup-budget.mjs`. The app itself doesn't change.
