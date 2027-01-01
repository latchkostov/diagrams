## Replies during a pause

The dependency can show a successful reply while the paused caller still holds unfinished work.
Cache fills and retry traffic wait for the caller to resume. If it goes down first, its failure
count and the upstream result agree. A sampled request that needed a partial fallback shows that
part as unanswered. No new controls are needed.
