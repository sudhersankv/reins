import type { AuditEntry } from "../api";
import { fmtTime } from "../lib/format";

/** Human-friendly labels for the server's audit vocabulary (guard-loop.ts / server.ts). */
export function auditLabel(action: string, actor: string): string {
  switch (action) {
    case "create_rollout":
      return "Rollout created";
    case "start":
      return "Rollout started";
    case "approve":
      return "Next step approved";
    case "pause":
      return "Paused";
    case "resume":
      return "Resumed";
    case "manual_rollback":
      return actor === "system" ? "Automatic rollback" : "Manual rollback";
    case "breach":
      return "Guardrail breach";
    case "rollback_applied":
      return actor === "system" ? "Automatic rollback applied" : "Rollback applied";
    case "set_weight_applied":
      return "Traffic weight applied";
    case "finalize":
      return "Finalize approved";
    case "finalize_applied":
      return "Candidate promoted to control";
    case "resolve":
      return "Incident resolved";
    case "resolve_applied":
      return "Marked healthy in Flagsmith";
    case "drift_detected":
      return "Changed outside Reins — paused";
    case "drift_accepted":
      return "Outside changes accepted — resumed";
    case "side_effect_failed":
      return "Side effect failed — retrying";
    default:
      return action;
  }
}

/** Newest first by timestamp (id breaks ties); never trust API order. */
export function sortAudit(audit: AuditEntry[]): AuditEntry[] {
  return [...audit].sort((a, b) => {
    const t = new Date(b.ts).getTime() - new Date(a.ts).getTime();
    return t !== 0 ? t : b.id - a.id;
  });
}

function reasonMessages(value: unknown): string[] | null {
  if (typeof value !== "object" || value === null) return null;
  const reasons = (value as { reasons?: unknown }).reasons;
  if (!Array.isArray(reasons)) return null;
  return reasons.map((r) =>
    typeof r === "object" && r !== null && "message" in r
      ? String((r as { message: unknown }).message)
      : JSON.stringify(r),
  );
}

function detailsText(details: Record<string, unknown>): string | null {
  // Drift entries carry the before/after diff lines.
  const diffs = details["diffs"];
  if (Array.isArray(diffs) && diffs.length > 0) {
    return diffs.map((d) => String(d)).join("\n");
  }
  // Breach entries carry the evaluation (with reason lines) nested.
  const fromEvaluation = reasonMessages(details["evaluation"]);
  if (fromEvaluation && fromEvaluation.length > 0) return fromEvaluation.join("\n");
  const direct = reasonMessages(details);
  if (direct && direct.length > 0) return direct.join("\n");
  const parts: string[] = [];
  const from = details["from"];
  const to = details["to"];
  if (typeof from === "string" && typeof to === "string") parts.push(`${from} → ${to}`);
  if (typeof details["error"] === "string") parts.push(details["error"]);
  return parts.length > 0 ? parts.join("\n") : null;
}

/** Newest first; system actors (guard loop) visually distinct from humans. */
export function AuditTrail({ audit }: { audit: AuditEntry[] }) {
  if (audit.length === 0) {
    return <div className="empty">No audit entries yet. Approvals and guard actions land here.</div>;
  }
  return (
    <ul className="audit-list" data-testid="audit-list">
      {sortAudit(audit).map((a) => {
        const isSystem = a.actor === "system";
        const text = detailsText(a.details);
        return (
          <li key={a.id}>
            <span className={`audit-actor ${isSystem ? "system" : "human"}`}>
              {isSystem ? "system" : a.actor}
            </span>
            <span>
              <span className="audit-action" title={a.action}>
                {auditLabel(a.action, a.actor)}
              </span>
              <span className="audit-ts num">{fmtTime(a.ts)}</span>
            </span>
            {text && <span className="audit-details">{text}</span>}
          </li>
        );
      })}
    </ul>
  );
}
