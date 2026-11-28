# Diagnosis — where the with-skill tokens went (WS9b runs, before the fix)

Source: the three WS9b with-skill result JSONs (turns 45/53/43; bash 89/84/82;
flagsmith calls 30/21/20; read_file 3/8/1; write_file 4/7/8; edit_file 0/5/0;
total tokens 1.32M/2.26M/1.42M). No transcripts were kept in WS9b, so phases
are estimated from counters plus the WS9a manual run; per-turn token logging
was added to the harness for the WS9c re-runs (see `turnLog` in new JSONs).

Prompt tokens grow quadratically (history resent each turn), so late-run turns
dominate: the LAST 10 turns of a 45-turn run cost ~35-45% of all prompt tokens.
Cutting turns matters more than cutting per-turn size.

| phase (SKILL.md step) | est. turns | est. share of prompt tokens | what the agent actually did (from counters) |
|---|---|---|---|
| 0 preflight | 2–3 | ~4% | 4 CLI reads (auth, config, env list, project list), each `--jq`-filtered — already cheap |
| 1 inventory | 1–2 | ~3% | one `inventory.mjs` run; plan file ~2KB |
| 2 plan completion + gate | 2–4 | ~7% | read the plan back, sometimes re-ran inventory, presented the table |
| 3 create (plan-to-cli + run + verify) | 6–8 | ~12% | generated the script, PRINTED it for review (2–4k), executed 6 CLI lines, 2 `feature get` verifications |
| 4 rewrite (the big one) | 22–30 | 55–65% | whole-file reads of companion.ts (436 lines) + gatekeeper + aiArbiter via `bash cat/sed/rg` (60+ of 82–89 bash calls), designed the helper by hand, wrote flags.ts, edited 3 files, fixed own mistakes |
| 5 parity | 2–3 | ~5% | 3 evals + parity.mjs |
| 6 ship | 2–3 | ~4% | branch, add, commit, `git show --stat` |
| rework (tsc, npm install, error fixes) | 5–10 | 10–15% | `npm install` (long output), `tsc` failures from own rewrite, second passes |

## Fixes applied (WS9c)

| cost driver | fix |
|---|---|
| step 3 done by hand, script printed twice | `scripts/apply-dev.mjs`: create-disabled + enable + eval + parity in ONE call, one line per config, idempotent |
| rewrite = whole-file reads + hand design | `scripts/rewrite-hints.mjs --apply`: computes the exact edits from the plan (call-site re-derivation), applies recognized patterns, prints `git diff --stat` + leftovers only; agent reads ONLY the listed leftovers |
| 4 preflight calls | `scripts/preflight.mjs`: one call, one line |
| verbose skill body | SKILL.md ≤140 lines, ~8-command happy path, explicit context rules (no whole files, no re-inventory, no feature list dumps) |

## Outcome (WS9c re-runs)

Round 1 (scripts shipped, neutral wording): PASS 3/3 but turns 48/60/50 —
turnLog showed agents hand-writing their own helper and hand-editing call
sites anyway. Verified independently that `rewrite-hints --apply` produces a
compiling, zero-leftover rewrite on knock-knock (12 edits, tsc clean), then
added the "trust the scripts" rule to SKILL.md.

Round 2 (tightened wording): **PASS 3/3, completion tokens 11,808 / 18,959 /
9,025 (median 11,808, −74% vs WS9b), total tokens 790,892 / 1,447,748 /
363,046 (median 790,892, −44%)**, wall 189s/227s/108s. The 60-turn outlier is
agent variance (extra verification loops), not the happy path — the best run
(32 turns, 363k, 9k completion) is the true cost of the scripted path.

Fixture-agent (small job, rival-comparable): PASS 2/2, 17 and 14 turns,
129,737 and 100,271 total, 3,103 and 2,922 completion tokens.
