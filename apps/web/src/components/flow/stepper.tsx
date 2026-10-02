import { Check } from "lucide-react";
import styles from "./stepper.module.css";

export function Stepper({
  steps,
  current,
}: {
  steps: readonly string[];
  current: number;
}) {
  return (
    <ol className={styles.stepper} aria-label="Etapas">
      {steps.map((label, index) => {
        const state =
          index < current ? "done" : index === current ? "current" : "future";
        return (
          <li
            key={label}
            className={styles.step}
            data-state={state}
            aria-current={state === "current" ? "step" : undefined}
          >
            <span className={styles.circle}>
              {state === "done" ? (
                <Check size={13} strokeWidth={3} aria-hidden="true" />
              ) : (
                index + 1
              )}
            </span>
            <span className={styles.label}>{label}</span>
            {index < steps.length - 1 ? (
              <span
                className={styles.line}
                data-done={index < current || undefined}
                aria-hidden="true"
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
