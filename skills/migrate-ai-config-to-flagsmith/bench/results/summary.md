# Bench results

| started | mode | model | turns | prompt tok | completion tok | total tok | cached prompt tok | retries | wall (w/o backoff) | checks | stop |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-11-27T23:12 | with-skill | claude-sonnet-5-5->claude-haiku-4-5->claude-haiku-4-5->claude-haiku-4-5->claude-haiku-4-5 | 45 | 1266695 | 52004 | 1318699 | 173920 | 93 | 1205s (520s w/o backoff) | PASS | stop |
| 2026-11-27T23:32 | without-skill | claude-sonnet-5-5->claude-haiku-4-5 | 45 | 1290596 | 46820 | 1337416 | 0 | 31 | 11265s (11055s w/o backoff) | FAIL features:FAIL parity:FAIL branch:ok typecheck:FAIL | llm-error |
| 2026-11-28T02:40 | without-skill | claude-sonnet-5-5 | 1 | 0 | 0 | 0 | 0 | 0 | 27s (27s w/o backoff) | FAIL features:FAIL parity:FAIL branch:FAIL typecheck:ok | llm-error |
| 2026-11-28T02:40 | with-skill | claude-sonnet-5-5 | 53 | 2218930 | 43731 | 2262661 | 226096 | 17 | 491s (416s w/o backoff) | PASS | stop |
| 2026-11-28T02:48 | without-skill | claude-sonnet-5-5 | 22 | 432314 | 59225 | 491539 | 0 | 0 | 489s (489s w/o backoff) | FAIL features:FAIL parity:FAIL branch:ok typecheck:FAIL | stop |
| 2026-11-28T02:56 | with-skill | claude-sonnet-5-5 | 43 | 1370404 | 45382 | 1415786 | 182616 | 0 | 404s (404s w/o backoff) | PASS | stop |
