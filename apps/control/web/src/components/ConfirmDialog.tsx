import { useEffect, useRef, type ReactNode } from "react";
import type { ConfirmCopy } from "../lib/actions";

/**
 * Native-<dialog> confirm for exposure-changing and destructive actions (D4).
 * States exactly what will change, with numbers, and names the recorded actor.
 */
export function ConfirmDialog({
  open,
  copy,
  actor,
  busy,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  copy: ConfirmCopy | null;
  actor: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    if (!open && dlg.open) dlg.close();
  }, [open]);

  useEffect(() => {
    const dlg = ref.current;
    if (!dlg) return;
    const onClose = () => onCancel();
    dlg.addEventListener("close", onClose);
    return () => dlg.removeEventListener("close", onClose);
  }, [onCancel]);

  if (!copy) return <dialog ref={ref} className="confirm" />;

  // Highlight numbers in the `what` sentence.
  const parts = copy.what.split(/(\d+(?:\.\d+)?%?)/g).filter((p) => p !== "");

  return (
    <dialog ref={ref} className="confirm" aria-labelledby="confirm-title">
      <h2 id="confirm-title">{copy.title}</h2>
      <p className="what">
        {parts.map((p, i) =>
          /^\d/.test(p) ? (
            <span className="num" key={i}>
              {p}
            </span>
          ) : (
            <span key={i}>{p}</span>
          ),
        )}
      </p>
      <p className="fine">
        {copy.fine} Recorded actor: <strong className="mono">{actor}</strong>.
      </p>
      {children}
      <div className="btn-row">
        <button
          type="button"
          className={copy.danger ? "r-btn r-btn--graphite r-btn--plain r-btn--sm act danger" : "r-btn r-btn--coral act"}
          onClick={onConfirm}
          disabled={busy}
          autoFocus
        >
          {busy ? "Working…" : copy.button}
        </button>
        <button type="button" className="r-btn r-btn--ghost r-btn--sm act" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </dialog>
  );
}
