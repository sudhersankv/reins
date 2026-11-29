import type { VariantView } from "../api";
import { Emblem, MonoLabel, Panel, Pill } from "../design";
import { fmtParams } from "../lib/format";
import { SplitBar } from "./SplitBar";

function VariantWindow({ v, role, feature }: { v: VariantView; role: string; feature: string }) {
  const val = v.value.ok ? v.value.value : null;
  return (
    <div
      className={`variant-chip ${v.key === "control" ? "is-control" : "is-candidate"}`}
      data-testid={`variant-card-${v.key}`}
      aria-label={`${v.key} variant`}
      title={`${feature} › ${v.key}: ${role}`}
    >
      <span className={`swatch ${v.key === "control" ? "control" : "candidate"}`} aria-hidden />
      <span className="chip-key mono">{v.key}</span>
      <span className="chip-weight r-num">{v.weight}%</span>
      <span className="chip-sep" aria-hidden>·</span>
      <span className="chip-model mono">{val?.model ?? "—"}</span>
      <span className="chip-sep" aria-hidden>·</span>
      <span className="chip-prompt mono">{val?.prompt ?? "—"}</span>
      <span className="chip-params mono">{val ? fmtParams(val.params) : "—"}</span>
      {!v.value.ok && <span className="chip-invalid mono">invalid: {v.value.error}</span>}
    </div>
  );
}

/**
 * "Who is serving": the actual Flagsmith objects behind this AI config. The
 * flag, its multivariate options with their JSON values, the live weights
 * Flagsmith is splitting by, and Feature Health.
 */
export function FlagsmithPanel({
  feature,
  enabled,
  environment,
  variants,
  candidateKey,
  health,
  flagsmithUrl,
}: {
  feature: string;
  enabled: boolean;
  environment: string;
  variants: VariantView[];
  candidateKey?: string;
  health: "healthy" | "unhealthy" | null;
  flagsmithUrl: string;
}) {
  const control = variants.find((v) => v.key === "control");
  const candidate = variants.find((v) => v.key === candidateKey) ?? variants.find((v) => v.key !== "control" && v.weight > 0);
  const candWeight = candidate?.weight ?? variants.filter((v) => v.key !== "control").reduce((s, v) => s + v.weight, 0);
  const ordered = [
    ...(control ? [control] : []),
    ...variants.filter((v) => v.key !== "control").sort((a, b) => (a.key === candidateKey ? -1 : b.key === candidateKey ? 1 : 0)),
  ];
  return (
    <Panel as="section" className="fs-panel" aria-label="Flagsmith flag">
      <header className="fs-head">
        <Emblem glyph="flag" size="sm" />
        <div className="fs-title">
          <MonoLabel>Flagsmith · who is serving</MonoLabel>
          <span className="r-body-sm">
            Flag <span className="mono fs-flag">{feature}</span> in {environment}
            {!enabled && <> · disabled, SDKs use code defaults</>}
          </span>
        </div>
        <div className="fs-meta">
          {health && (
            <Pill tone={health === "healthy" ? "good" : "coral"} data-testid={`health-${health}`}>
              Feature Health: {health}
            </Pill>
          )}
          <a className="fs-link r-nav-link" href={flagsmithUrl} target="_blank" rel="noreferrer">
            Open in Flagsmith ↗
          </a>
        </div>
      </header>
      <div className="fs-split">
        <SplitBar controlWeight={control?.weight ?? 100} candidateWeight={candWeight} />
      </div>
      <div className="fs-variants" style={{ gridTemplateColumns: `repeat(${Math.min(ordered.length, 3)}, minmax(0, 1fr))` }}>
        {ordered.map((v) => (
          <VariantWindow
            key={v.key}
            v={v}
            feature={feature}
            role={
              v.key === "control"
                ? "Control: the current version"
                : v.key === candidateKey
                  ? "Candidate under test"
                  : "Variant, not in a rollout"
            }
          />
        ))}
      </div>
    </Panel>
  );
}
