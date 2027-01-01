## Replies during a pause

The dependency can show a successful reply while the paused caller still holds unfinished work.
If the caller goes down first, its failure count and the upstream result now agree. A sampled
request that needed a partial fallback shows that part as unanswered. No new controls are needed.
