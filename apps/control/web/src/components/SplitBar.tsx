/** The signature traffic-split gauge: control (neutral) vs candidate (cyan). */

export function SplitBar({
  controlWeight,
  candidateWeight,
  showLegend = false,
}: {
  controlWeight: number;
  candidateWeight: number;
  showLegend?: boolean;
}) {
  const cand = Math.max(0, Math.min(100, candidateWeight));
  const ctrl = Math.max(0, 100 - cand);
  void controlWeight; // control always takes the remainder (API convention)
  return (
    <div>
      <div
        className="splitbar"
        role="img"
        aria-label={`traffic split: control ${ctrl}%, candidate ${cand}%`}
      >
        {ctrl > 0 && <div className="seg-control" style={{ width: `${ctrl}%` }} />}
        {cand > 0 && <div className="seg-candidate" style={{ width: `${cand}%` }} />}
      </div>
      {showLegend && (
        <div className="splitbar-legend">
          <span className="key">
            <span className="swatch control" /> control <span className="num">{ctrl}%</span>
          </span>
          <span className="key">
            <span className="swatch candidate" /> candidate <span className="num">{cand}%</span>
          </span>
        </div>
      )}
    </div>
  );
}
