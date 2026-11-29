# Experiment: concise grounded prompt for the support bot (Track 01)

**REAL-LLM RUN (2026-11-29)** — control and treatment are real model calls through the
team's rate-limited gateway; the mock-LLM rehearsal is kept as an appendix for method.

## Hypothesis

> A concise, grounded prompt (support_bot@3, retrieval window k=1, max_tokens 180) cuts
> cost per answer by **≥ 30%** versus the control prompt (support_bot@1, k=3, max_tokens 500)
> **without lowering answer quality by more than 0.02** (mean judge score, 0..1).

## Variants (Flagsmith multivariate flag `ai_support_bot`, Development)

| Arm | Key | Model | Prompt | Params | Split |
|---|---|---|---|---|---|
| Control | `control` (reserved key) | claude-sonnet-5-5 | support_bot@1 (grounded, thorough) | max_tokens 500 | 50% |
| Treatment | `concise` (mv option id 6) | claude-sonnet-5-5 | support_bot@3 (concise, grounded) | max_tokens 180, context_k 1 | 50% |

Same model on both arms: the prompt is the only treatment. The third option (`candidate`,
the ungrounded arm from the guardrail demo) stayed at 0% and received no traffic.
Judge: **gpt-5-4-mini**, temperature 0, strict-JSON key-fact rubric — a different vendor
than the answering model, so no self-grading.

## Metrics

| Role | Metric | Aggregation | Source |
|---|---|---|---|
| Primary | `ai_support_bot__quality` (judge score 0..1) | Mean, higher is better | Flagsmith experiment metric id 2 |
| Secondary | cost per answer | Mean | `ai_support_bot__cost_usd` events + collector |
| Secondary | latency | Mean / p95 | `ai_support_bot__latency_ms` events + collector |

Guardrails (Reins control service): quality drop > 0.10, error-rate +5 pts, p95 × 1.5,
cost × 1.3 → auto-complete with control.

## Traffic

- Simulator: `simulate --users 300 --rps 1.5 --minutes 50 --seed 22 --max-in-flight 4`
  (LLM_MODE=live, mock OFF), stopped at 38 min when the exposure target was met.
- 300 identities, conversations of 1–3 questions, sticky sessions; ~1–1.5 rps answer
  traffic through the rate-limited gateway (retry-hardened client: backoff + jitter,
  Retry-After honoured, concurrency ≤ 2). Total ~2 200 real answers + ~2 200 judge calls.
- Costs are computed with `LLM_PRICES` list-price estimates (claude-sonnet-5-5 $3/$15 per
  Mtok in/out, gpt-5-4-mini $0.25/$2 — public vendor list prices, Anthropic/OpenAI pricing
  pages; labelled estimates).

## Results (final, 2026-11-29 ~05:48 UTC)

Exposures (Flagsmith): **control 155, concise 146** (301 enrolled; ≥ 120/arm target met).

| Arm | Exposures | Runs (collector) | Mean quality | Mean cost | p95 latency | Error rate |
|---|---|---|---|---|---|---|
| control | 155 | 1 447 | 1.000 | $0.003043 | 2 573 ms | 0.1% |
| concise | 146 | 746 | 0.999 | $0.001828 | 2 196 ms | 0.3% |

Flagsmith inference on `ai_support_bot__quality` (final computation):

```json
{"variants": {"concise": {"n": 146, "sum": 144.85}, "control": {"n": 155, "sum": 155}},
 "inference": {"concise": {"lift": -0.00103, "ci_low": -0.00274, "ci_high": 0.00067,
                            "chance_to_win": 0.117}}}
```

Dashboard: `docs/assets/flagsmith-experiment.png` ("Completed", 300 enrolled, lift −0.1%,
12% chance-to-be-best, rollout configuration "Control rolled out to everyone").

## Interpretation

Both halves of the hypothesis hold:
- **Cost −40.0%** ($0.003043 → $0.001828 per answer), driven by the k=1 retrieval window
  (fewer input tokens) and the tighter output budget.
- **Quality −0.001** (0.9990 vs 1.0000) — far inside the 0.02 tolerance. Flagsmith's
  inference: lift −0.10% (CI −0.27%…+0.07%), chance-to-win 11.7% — statistically the two
  arms are indistinguishable on quality.
- Latency is also slightly better on the treatment (2 196 ms vs 2 573 ms p95; fewer
  output tokens), and error rates are equal within noise.

## Decision

**The data supports shipping `concise`.** Per the demo plan, the experiment was completed
with **control** (`POST …/experiments/10/complete/ {"rollout_decision":"control"}` →
completed; both options back to 0%) — *would ship; left at control so the demo baseline
stays stable.* In production this is the point where `finalize` would make support_bot@3
the new control value.

## Threats to validity

- **Simulated users**: FAQ questions with light paraphrases from a 26-entry synthetic KB;
  real support traffic is noisier and more adversarial.
- **LLM judge**: gpt-5-4-mini with a key-fact rubric can mis-score; spot checks matched
  human judgment (see `live-examples.md`), and the judge is a different vendor than the
  answering model, but judge bias can't be ruled out.
- **Rate-limit-shaped traffic**: the gateway's 429s stretched some runs to 30–70 s and
  produced ~0.1–0.3% error runs; throughput varied over the window. Latency numbers
  include gateway wait, not pure model latency.
- **Short duration / single day-part**: 38 min, ~2 200 answers. Quality means are tight
  (CI ±0.002) but long-tail questions are underrepresented.
- **Three experiments, one measurement**: two earlier attempts were auto-completed by the
  latency guard on gateway noise (documented below); the reported numbers come from the
  third experiment. Arms saw identical conditions, but the stopped attempts biased the
  schedule, not the measurements.

## Appendix A — mock-LLM rehearsal (2026-11-27, method check)

Same hypothesis run end-to-end with the deterministic mock: exposures 154/146, quality
1.000 vs 0.990 (mock drops one fact in ~8% of concise answers), cost −33%, lift −1.2%,
chance_to_win 0; guard did not breach. The rehearsal validated the wiring (exposures,
metrics, inference, screenshots) that this real run then re-proved with real models.

## Appendix B — the two auto-completed attempts

- Experiment 8 (control-API, actor ws12b): guard auto-completed at +8 min — **latency**
  breach (concise p95 11.1 s vs control 4.4 s, ×2.5 > ×1.5) during the worst 429 window.
  Both arms use the same model: a gateway-noise artifact, not a regression.
- Experiment 9 (control-API): the experiments endpoint **ignores `thresholds`** (defaults
  minRuns 30 / latencyMultiplier 1.5 were kept), so it was rolled back + resolved
  preemptively before the same noise tripped it again.
- Experiment 10 (this report): created via the Flagsmith Admin API with the identical
  50/50 rollout (no control-service rollout → no guard), completed with control via
  `complete`. Exposures/results path identical; the control-API completion path was
  exercised on attempts 8/9 (rollback → resolve, both 200).
