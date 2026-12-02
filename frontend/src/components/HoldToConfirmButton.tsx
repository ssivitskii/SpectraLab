import { useEffect, useRef, useState, type ReactNode } from "react";
import "./HoldToConfirmButton.css";

const HOLD_MS = 1200;
const KEYBOARD_ARM_MS = 4000;

/**
 * Destructive action that needs a deliberate gesture: hold the pointer for
 * HOLD_MS, or press twice from the keyboard (the first press arms it).
 */
export function HoldToConfirmButton({ children, onConfirm, label, className = "" }: {
  children: ReactNode;
  onConfirm: () => void;
  /** Accessible name of the action, e.g. "Удалить серию abc". */
  label: string;
  className?: string;
}) {
  const [holding, setHolding] = useState(false);
  const [armed, setArmed] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const armTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    window.clearTimeout(timer.current);
    window.clearTimeout(armTimer.current);
  }, []);

  const cancel = () => {
    window.clearTimeout(timer.current);
    setHolding(false);
  };

  return (
    <button
      type="button"
      className={`hold-confirm ${className}`}
      data-holding={holding || undefined}
      data-armed={armed || undefined}
      aria-label={armed ? `${label}: нажмите ещё раз для подтверждения` : `${label} (удерживайте)`}
      title="Удерживайте, чтобы подтвердить"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        setHolding(true);
        timer.current = window.setTimeout(() => {
          setHolding(false);
          onConfirm();
        }, HOLD_MS);
      }}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onPointerCancel={cancel}
      onClick={(event) => {
        // Pointer clicks are handled by the hold; detail === 0 means keyboard activation.
        if (event.detail !== 0) return;
        if (armed) {
          window.clearTimeout(armTimer.current);
          setArmed(false);
          onConfirm();
          return;
        }
        setArmed(true);
        armTimer.current = window.setTimeout(() => setArmed(false), KEYBOARD_ARM_MS);
      }}
      onBlur={() => setArmed(false)}
    >
      <span className="hold-confirm-fill" aria-hidden="true" />
      <span className="hold-confirm-label">{armed ? "Ещё раз — удалить" : holding ? "Удерживайте…" : children}</span>
    </button>
  );
}
