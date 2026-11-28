/**
 * The guard loop (SPEC §5.3). Every REINS_GUARD_INTERVAL_MS (default 30 s), for each active
 * rollout, it compares the candidate against the control arm (ALL runs not on the candidate
 * — M2) over the rollout's sliding window and, on breach, rolls back automatically (D4: the
 * system may always make things safer):
 *   - rollout mode: candidate weight → 0 via the Admin API
 *   - experiment mode: experiment complete(rollout_decision "control") — env weights do not
 *     affect experiment traffic (SPEC §5.4, infra.md Q2)
 *   - Feature Health "unhealthy" event with the exact breach numbers
 *   - audit entry with those numbers, optional alert webhook
 *
 * Safety properties:
 * - Crash-safe: transitions persist with a pending_action BEFORE side effects run; failed or
 *   interrupted side effects are retried every tick until they succeed.
 * - Race-safe (H1): every rollout update is optimistic (WHERE id AND version); a human action
 *   concurrent with a breach loses with 409 "state changed, reload" — the breach always wins.
 * - A pending, unapplied rollback blocks all further actions (H2, 409 rollback_pending).
 * - A failing non-rollback side effect never disables the guard (H3): evaluation continues
 *   and a breach supersedes the pending action.
 * - L4: the Postgres advisory lock is held with an error handler; on connection loss the
 *   loop stops ticking and re-acquires with backoff. The loop never throws.
 */
import type { Logger } from "reins";
import type { ControlConfig, ReinsEnvironment } from "./config.js";
import { envByName } from "./config.js";
import { buildSnapshot, diffBaseline, type DriftBaseline } from "./drift.js";
import type { AdminApi } from "./flagsmith-admin.js";
import { ExperimentConflictError } from "./flagsmith-admin.js";
import type { Evaluation, Reason } from "./guardrails.js";
import { emptyStats, evaluate } from "./guardrails.js";
import type { Actor } from "./rollout-machine.js";
import { isGuarded, transition, type MachineState, type RolloutEvent } from "./rollout-machine.js";
import type { ControlStore, LoopLock, RolloutRow } from "./store.js";

export interface GuardLoopDeps {
  store: ControlStore;
  admin: AdminApi;
  config: ControlConfig;
  logger?: Logger;
  /** Find-or-create + cache the Feature Health webhook URL. */
  getHealthWebhookUrl: () => Promise<string>;
  now?: () => Date;
  /** Base delay for advisory-lock re-acquisition backoff (L4). Default 1 000 ms. */
  lockRetryBaseMs?: number;
}

export type ApplyErrorCode =
  | "illegal_transition"
  | "forbidden_actor"
  | "invalid_state"
  | "state_changed"
  | "rollback_pending"
  | "not_found";

export type ApplyResult =
  | { ok: true; rollout: RolloutRow }
  | { ok: false; code: ApplyErrorCode; error: string };

const nullLogger: Logger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function reasonTextBlocks(reasons: Reason[]): { text: string; title?: string }[] {
  return reasons.map((r) => ({ title: `guardrail: ${r.rule}`, text: r.message }));
}

/** One side_effect_failed audit per distinct error message per 10 minutes (H3). */
const FAILURE_AUDIT_WINDOW_MS = 10 * 60_000;

export class GuardLoop {
  private readonly store: ControlStore;
  private readonly admin: AdminApi;
  private readonly config: ControlConfig;
  private readonly logger: Logger;
  private readonly getHealthWebhookUrl: () => Promise<string>;
  private readonly now: () => Date;
  private readonly lockRetryBaseMs: number;

  private timer: NodeJS.Timeout | null = null;
  private lock: LoopLock | null = null;
  private stopped = false;
  private ticking = false;
  private readonly failures = new Map<
    string,
    { message: string; count: number; lastAuditedAt: number }
  >();

  constructor(deps: GuardLoopDeps) {
    this.store = deps.store;
    this.admin = deps.admin;
    this.config = deps.config;
    this.logger = deps.logger ?? nullLogger;
    this.getHealthWebhookUrl = deps.getHealthWebhookUrl;
    this.now = deps.now ?? (() => new Date());
    this.lockRetryBaseMs = deps.lockRetryBaseMs ?? 1_000;
  }

  /**
   * Start the loop. Resolves true when the advisory lock was acquired on the first attempt;
   * otherwise keeps retrying in the background with backoff (L4).
   */
  async start(): Promise<boolean> {
    this.stopped = false;
    const acquired = await this.tryAcquire();
    if (!acquired) {
      void this.maintainLock(this.lockRetryBaseMs);
    }
    return acquired;
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.stopTicker();
    if (this.lock) {
      await this.lock.release().catch(() => {});
      this.lock = null;
    }
  }

  /** Whether the loop currently holds the advisory lock (tests / diagnostics). */
  get lockHeld(): boolean {
    return this.lock !== null;
  }

  private async tryAcquire(): Promise<boolean> {
    try {
      const lock = await this.store.acquireLoopLock();
      if (!lock) {
        return false;
      }
      this.lock = lock;
      lock.onError((err) => {
        this.logger.error(`guard loop: advisory lock connection lost: ${String(err)}`);
        void this.onLockLost();
      });
      this.startTicker();
      return true;
    } catch (e) {
      this.logger.error(`guard loop: lock acquisition failed: ${String(e)}`);
      return false;
    }
  }

  private async onLockLost(): Promise<void> {
    this.stopTicker();
    if (this.lock) {
      await this.lock.release().catch(() => {});
      this.lock = null;
    }
    if (!this.stopped) {
      await this.maintainLock(this.lockRetryBaseMs);
    }
  }

  private async maintainLock(initialDelayMs: number): Promise<void> {
    let delay = initialDelayMs;
    while (!this.stopped && this.lock === null) {
      this.logger.warn(`guard loop: retrying advisory lock in ${delay}ms`);
      await sleep(delay);
      if (await this.tryAcquire()) {
        this.logger.info("guard loop: advisory lock (re)acquired");
        return;
      }
      delay = Math.min(delay * 2, 30_000);
    }
  }

  private startTicker(): void {
    if (this.timer || this.stopped) {
      return;
    }
    this.timer = setInterval(() => {
      void this.tickSafe();
    }, this.config.guardIntervalMs);
    this.timer.unref?.();
    void this.tickSafe();
  }

  private stopTicker(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async tickSafe(): Promise<void> {
    if (this.ticking || this.lock === null) {
      return;
    }
    this.ticking = true;
    try {
      await this.tick();
    } catch (e) {
      this.logger.error(`guard loop: tick failed: ${String(e)}`);
    } finally {
      this.ticking = false;
    }
  }

  /** One pass over all guardable rollouts. Never throws per-rollout. */
  async tick(): Promise<void> {
    const rollouts = await this.store.listGuardableRollouts();
    for (const rollout of rollouts) {
      try {
        await this.process(rollout);
      } catch (e) {
        this.logger.error(
          `guard loop: rollout ${rollout.id} (${rollout.feature}) failed: ${String(e)}`,
        );
      }
    }
  }

  private async process(rollout: RolloutRow): Promise<void> {
    // A pending rollback takes priority and short-circuits evaluation (H3): the rollout is
    // already rolled back; only its side effects remain.
    if (rollout.pendingAction === "rollback") {
      await this.settlePending(rollout);
      return;
    }
    // Other pending side effects are retried but do NOT disable the guard (H3).
    let current = rollout;
    if (current.pendingAction !== null) {
      await this.settlePending(current);
      current = (await this.store.getRollout(current.id)) ?? current;
    }
    if (!isGuarded(current.state)) {
      return;
    }

    // Out-of-band change detection: rollout mode, live-traffic states, nothing pending.
    // Experiment mode is skipped (Flagsmith owns the split); paused-for-drift resumes via
    // a human accepting the new baseline (drift_accepted).
    if (
      current.mode === "rollout" &&
      current.pendingAction === null &&
      (current.state === "canary" || current.state === "ramp" || current.state === "full")
    ) {
      const drifted = await this.checkDrift(current);
      if (drifted) {
        return; // paused this tick; guardrail evaluation continues next tick
      }
    }

    // Control arm = every run in the window NOT on the candidate (M2).
    const [control, perVariant] = await Promise.all([
      this.store.statsExcludingVariant(
        current.feature,
        current.environment,
        current.windowMinutes,
        current.candidateKey,
      ),
      this.store.statsPerVariant(current.feature, current.environment, current.windowMinutes),
    ]);
    const candidate = perVariant.get(current.candidateKey) ?? emptyStats();
    const evaluation = evaluate(control, candidate, current.thresholds);
    if (evaluation.verdict !== "breach") {
      return;
    }

    this.logger.warn(
      `guard loop: BREACH on ${current.feature}/${current.environment} ` +
        `(${current.candidateKey}): ${evaluation.reasons.map((r) => r.message).join("; ")}`,
    );
    await this.applyEvent(current, "breach", { kind: "system" }, {
      evaluation,
      control,
      candidate,
    });
  }

  /**
   * Compare the live env-default feature state with the Reins-applied baseline. On mismatch:
   * pause (system; D4-safe), audit `drift_detected` with the diff, optional alert webhook.
   * The human's change is NEVER reverted automatically. Returns true when a drift pause
   * happened. Flagsmith read failures are tolerated (no verdict on a read error).
   */
  private async checkDrift(rollout: RolloutRow): Promise<boolean> {
    const env = envByName(this.config, rollout.environment);
    if (!env) {
      return false;
    }
    if (rollout.baseline === null) {
      // Row predates drift detection: adopt the current state silently (no verdict).
      const baseline = await this.captureBaseline(rollout, env);
      if (baseline !== null) {
        await this.store
          .updateRollout(rollout.id, { baseline }, rollout.version)
          .catch(() => {});
      }
      return false;
    }
    const actual = await this.captureBaseline(rollout, env);
    if (actual === null) {
      return false; // read failure — no drift verdict
    }
    const diffs = diffBaseline(rollout.baseline, actual);
    if (diffs.length === 0) {
      return false;
    }
    this.logger.warn(
      `guard loop: DRIFT on ${rollout.feature}/${rollout.environment}: ${diffs.join("; ")}`,
    );
    const paused = await this.applyEvent(rollout, "pause", { kind: "system" }, { drift: diffs });
    if (!paused.ok) {
      return false;
    }
    await this.store.addAudit({
      rolloutId: rollout.id,
      feature: rollout.feature,
      environment: rollout.environment,
      actor: "system",
      action: "drift_detected",
      details: { diffs },
    });
    await this.sendDriftAlert(rollout, diffs);
    return true;
  }

  /** Read the live Flagsmith state as a drift snapshot. Null on read failure (tolerated). */
  private async captureBaseline(
    rollout: RolloutRow,
    env: ReinsEnvironment,
  ): Promise<DriftBaseline | null> {
    try {
      const [row, feature] = await Promise.all([
        this.admin.getEnvFeatureState(env.key, rollout.featureId),
        this.admin.getFeature(rollout.featureId),
      ]);
      return buildSnapshot(
        rollout.candidateOptionId,
        row,
        feature.multivariate_options,
      );
    } catch (e) {
      this.logger.warn(`guard loop: drift snapshot failed for ${rollout.feature}: ${String(e)}`);
      return null;
    }
  }

  private async sendDriftAlert(rollout: RolloutRow, diffs: string[]): Promise<void> {
    const url = this.config.alertWebhookUrl;
    if (!url) {
      return;
    }
    try {
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "drift_detected",
          text: `Reins paused ${rollout.feature} (${rollout.candidateKey}) in ${rollout.environment}: changed outside Reins`,
          rolloutId: rollout.id,
          feature: rollout.feature,
          environment: rollout.environment,
          diffs,
          ts: this.now().toISOString(),
        }),
        signal: AbortSignal.timeout(5_000),
      });
    } catch (e) {
      this.logger.warn(`guard loop: drift alert webhook failed: ${String(e)}`);
    }
  }

  /**
   * Run a machine transition with optimistic concurrency (H1): the state write carries the
   * row's version; on conflict the row is reloaded and the decision re-taken against fresh
   * state (a breach stays legal from ramp/full, so it still wins the race). Persisted BEFORE
   * side effects; then side effects settle immediately.
   */
  async applyEvent(
    rollout: RolloutRow,
    event: RolloutEvent,
    actor: Actor,
    auditDetails: Record<string, unknown> = {},
    maxAttempts = 3,
  ): Promise<ApplyResult> {
    let current = rollout;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      // H2: never overwrite an unapplied rollback — a human must wait for it to settle.
      if (current.pendingAction === "rollback") {
        return {
          ok: false,
          code: "rollback_pending",
          error: "a rollback is still being applied; resolve/approve once it has finished",
        };
      }
      const machine: MachineState = {
        state: current.state,
        stepIndex: current.stepIndex,
        steps: current.steps,
        pausedFrom: current.pausedFrom,
      };
      const result = transition(machine, event, actor);
      if (!result.ok) {
        if (attempt > 0) {
          // Lost a race: the fresh state no longer allows the action.
          return { ok: false, code: "state_changed", error: "state changed, reload" };
        }
        return { ok: false, code: result.error.code, error: result.error.message };
      }

      const pending = this.pendingFor(event, result.intents, auditDetails, current);
      const applied = await this.store.updateRollout(
        current.id,
        {
          state: result.next.state,
          stepIndex: result.next.stepIndex,
          pausedFrom: result.next.pausedFrom,
          pendingAction: pending.action,
          pendingDetails: pending.details,
          lastError: null,
        },
        current.version,
      );
      if (!applied) {
        const fresh = await this.store.getRollout(current.id);
        if (!fresh) {
          return { ok: false, code: "not_found", error: "rollout no longer exists" };
        }
        current = fresh; // re-decide against the fresh state (H1)
        continue;
      }

      const actorName = actor.kind === "human" ? actor.name : "system";
      await this.store.addAudit({
        rolloutId: current.id,
        feature: current.feature,
        environment: current.environment,
        actor: actorName,
        action: event,
        details: {
          from: current.state,
          to: result.next.state,
          stepIndex: result.next.stepIndex,
          mode: current.mode,
          ...auditDetails,
        },
      });

      const fresh = await this.store.getRollout(current.id);
      if (fresh && fresh.pendingAction !== null) {
        await this.settlePending(fresh);
      }

      // Drift: a human resume ACCEPTS the current Flagsmith state as the new baseline.
      if (event === "resume" && current.mode === "rollout") {
        const env = envByName(this.config, current.environment);
        const baseline = env ? await this.captureBaseline(current, env) : null;
        if (baseline !== null) {
          const row = await this.store.getRollout(current.id);
          if (row) {
            await this.store.updateRollout(current.id, { baseline }, row.version);
            await this.store.addAudit({
              rolloutId: current.id,
              feature: current.feature,
              environment: current.environment,
              actor: actorName,
              action: "drift_accepted",
              details: {
                candidateWeight: baseline.candidateWeight,
                enabled: baseline.enabled,
              },
            });
          }
        }
      }
      return { ok: true, rollout: (await this.store.getRollout(current.id)) ?? current };
    }
    return { ok: false, code: "state_changed", error: "state changed, reload" };
  }

  private pendingFor(
    event: RolloutEvent,
    intents: { type: string; weight?: number }[],
    auditDetails: Record<string, unknown>,
    rollout: RolloutRow,
  ): { action: RolloutRow["pendingAction"]; details: Record<string, unknown> | null } {
    switch (event) {
      case "start":
      case "approve": {
        const intent = intents.find((i) => i.type === "set_candidate_weight");
        // Experiment mode: env weights don't apply (SPEC §5.4) — nothing to settle.
        if (rollout.mode === "experiment") {
          return { action: null, details: null };
        }
        return intent?.type === "set_candidate_weight"
          ? { action: "set_weight", details: { weight: intent.weight } }
          : { action: null, details: null };
      }
      case "breach":
      case "manual_rollback":
        return {
          action: "rollback",
          details: {
            reasons: (auditDetails["evaluation"] as Evaluation | undefined)?.reasons ?? [],
          },
        };
      case "finalize":
        return { action: "finalize", details: null };
      case "resolve":
        return { action: "resolve", details: null };
      case "pause":
        // L2: experiment-mode pause/resume go through the Flagsmith experiment API.
        return rollout.mode === "experiment"
          ? { action: "pause_experiment", details: null }
          : { action: null, details: null };
      case "resume":
        return rollout.mode === "experiment"
          ? { action: "resume_experiment", details: null }
          : { action: null, details: null };
      default:
        return { action: null, details: null };
    }
  }

  /**
   * Apply (or retry) a rollout's pending side effects. Idempotent; on failure the action
   * stays pending and is retried on the next tick. Never throws.
   */
  async settlePending(rollout: RolloutRow): Promise<void> {
    const action = rollout.pendingAction;
    if (action === null) {
      return;
    }
    const env = envByName(this.config, rollout.environment);
    if (!env) {
      await this.markFailed(rollout, `unknown environment "${rollout.environment}"`);
      return;
    }
    try {
      if (action === "set_weight") {
        await this.applySetWeight(rollout, env);
      } else if (action === "rollback") {
        await this.applyRollbackEffects(rollout, env);
      } else if (action === "finalize") {
        await this.applyFinalizeEffects(rollout, env);
      } else if (action === "resolve") {
        await this.applyResolveEffects(rollout, env);
      } else if (action === "pause_experiment") {
        await this.admin.pauseExperiment(env.key, requireExperimentId(rollout));
      } else if (action === "resume_experiment") {
        await this.admin.startExperiment(env.key, requireExperimentId(rollout));
      }
      // Keep the drift baseline in sync with what we just applied (same atomic update).
      let baseline: DriftBaseline | undefined;
      if (action === "set_weight" && rollout.mode === "rollout") {
        baseline =
          rollout.baseline === null
            ? ((await this.captureBaseline(rollout, env)) ?? undefined) // first weight: full snapshot
            : { ...rollout.baseline, candidateWeight: Number(rollout.pendingDetails?.["weight"]) };
      }
      const cleared = await this.store.updateRollout(
        rollout.id,
        {
          pendingAction: null,
          pendingDetails: null,
          lastError: null,
          ...(baseline !== undefined ? { baseline } : {}),
        },
        rollout.version,
      );
      if (!cleared) {
        return; // someone else moved the row; the next tick re-converges idempotently
      }
      this.failures.delete(rollout.id);
      await this.store.addAudit({
        rolloutId: rollout.id,
        feature: rollout.feature,
        environment: rollout.environment,
        actor: "system",
        action: `${action}_applied`,
        details: { mode: rollout.mode },
      });
    } catch (e) {
      if (e instanceof ExperimentConflictError) {
        // L5: completed with a different decision — surface it; never silently succeed.
        await this.store.updateRollout(
          rollout.id,
          { pendingAction: null, lastError: e.message.slice(0, 500) },
          rollout.version,
        );
        await this.store.addAudit({
          rolloutId: rollout.id,
          feature: rollout.feature,
          environment: rollout.environment,
          actor: "system",
          action: "side_effect_conflict",
          details: {
            pendingAction: action,
            experimentId: e.experimentId,
            requested: e.requested,
            actual: e.actual,
          },
        });
        return;
      }
      await this.markFailed(rollout, String(e));
    }
  }

  /** Bounded failure reporting (H3): one audit per distinct error message per 10 minutes. */
  private async markFailed(rollout: RolloutRow, message: string): Promise<void> {
    this.logger.error(`guard loop: side effects for rollout ${rollout.id} failed: ${message}`);
    const nowMs = this.now().getTime();
    const prev = this.failures.get(rollout.id);
    const sameMessage = prev?.message === message;
    const count = sameMessage ? prev.count + 1 : 1;
    const lastError = `${message.slice(0, 430)} (failed ${count}x in a row)`;
    await this.store
      .updateRollout(rollout.id, { lastError }, rollout.version)
      .catch(() => {});
    const shouldAudit =
      !sameMessage || nowMs - prev.lastAuditedAt > FAILURE_AUDIT_WINDOW_MS;
    this.failures.set(rollout.id, {
      message,
      count,
      lastAuditedAt: shouldAudit ? nowMs : prev.lastAuditedAt,
    });
    if (shouldAudit) {
      await this.store.addAudit({
        rolloutId: rollout.id,
        feature: rollout.feature,
        environment: rollout.environment,
        actor: "system",
        action: "side_effect_failed",
        details: { pendingAction: rollout.pendingAction, error: message.slice(0, 500), count },
      });
    }
  }

  /**
   * Set the candidate's env-default weight (rollout mode). Experiment mode never reaches
   * here — pendingFor() emits no set_weight for it (SPEC §5.4).
   */
  private async applySetWeight(rollout: RolloutRow, env: ReinsEnvironment): Promise<void> {
    const weight = Number(rollout.pendingDetails?.["weight"]);
    if (!Number.isInteger(weight) || weight < 0 || weight > 100) {
      throw new Error(`set_weight pending without a valid weight: ${String(rollout.pendingDetails)}`);
    }
    const row = await this.admin.getEnvFeatureState(env.key, rollout.featureId);
    await this.admin.setOptionWeight(env.key, row, rollout.candidateOptionId, weight);
  }

  private async applyRollbackEffects(
    rollout: RolloutRow,
    env: ReinsEnvironment,
  ): Promise<void> {
    if (rollout.mode === "experiment") {
      await this.admin.completeExperiment(env.key, requireExperimentId(rollout), "control");
    } else {
      const row = await this.admin.getEnvFeatureState(env.key, rollout.featureId);
      await this.admin.setOptionWeight(env.key, row, rollout.candidateOptionId, 0);
    }
    const reasons = (rollout.pendingDetails?.["reasons"] as Reason[] | undefined) ?? [];
    const webhook = await this.getHealthWebhookUrl();
    await this.admin.postHealthEvent(webhook, {
      feature: rollout.feature,
      environment: rollout.environment,
      status: "unhealthy",
      textBlocks:
        reasons.length > 0
          ? reasonTextBlocks(reasons)
          : [{ title: "reins", text: "rolled back" }],
    });
    await this.sendAlert(rollout, reasons);
  }

  private async applyFinalizeEffects(
    rollout: RolloutRow,
    env: ReinsEnvironment,
  ): Promise<void> {
    if (rollout.mode === "experiment") {
      await this.admin.completeExperiment(
        env.key,
        requireExperimentId(rollout),
        "variant",
        rollout.candidateOptionId,
      );
      return;
    }
    // Promote the candidate's value to the environment control value, re-labelled
    // "control" (SPEC §5.2 finalize), and set the candidate weight to 0. The option itself
    // is kept: deleting it would orphan experiment attribution and collected runs.
    const row = await this.admin.getEnvFeatureState(env.key, rollout.featureId);
    const feature = await this.admin.getFeature(rollout.featureId);
    const option = feature.multivariate_options.find((o) => o.id === rollout.candidateOptionId);
    if (!option || option.string_value === null) {
      throw new Error(`candidate option ${rollout.candidateOptionId} not found on feature`);
    }
    const candidateValue = JSON.parse(option.string_value) as Record<string, unknown>;
    candidateValue["variant"] = "control";
    await this.admin.putFeatureState(env.key, row, {
      controlValue: JSON.stringify(candidateValue),
      weights: new Map([[rollout.candidateOptionId, 0]]),
    });
  }

  private async applyResolveEffects(
    rollout: RolloutRow,
    _env: ReinsEnvironment,
  ): Promise<void> {
    const webhook = await this.getHealthWebhookUrl();
    await this.admin.postHealthEvent(webhook, {
      feature: rollout.feature,
      environment: rollout.environment,
      status: "healthy",
      textBlocks: [{ title: "reins", text: "incident marked resolved" }],
    });
  }

  private async sendAlert(rollout: RolloutRow, reasons: Reason[]): Promise<void> {
    const url = this.config.alertWebhookUrl;
    if (!url) {
      return;
    }
    try {
      await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `Reins rolled back ${rollout.feature} (${rollout.candidateKey}) in ${rollout.environment}`,
          rolloutId: rollout.id,
          feature: rollout.feature,
          environment: rollout.environment,
          reasons: reasons.map((r) => r.message),
          ts: this.now().toISOString(),
        }),
        signal: AbortSignal.timeout(5_000),
      });
    } catch (e) {
      this.logger.warn(`guard loop: alert webhook failed: ${String(e)}`);
    }
  }
}

function requireExperimentId(rollout: RolloutRow): number {
  if (rollout.experimentId === null) {
    throw new Error("experiment-mode rollout has no experiment id");
  }
  return rollout.experimentId;
}
