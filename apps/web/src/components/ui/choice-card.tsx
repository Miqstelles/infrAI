import type { LucideIcon } from "lucide-react";
import styles from "./choice-card.module.css";

type ChoiceCardProps = Readonly<{
  icon: LucideIcon;
  title: string;
  description: string;
  /** Undefined renders an action card; a boolean renders a radio option. */
  selected?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}>;

export function ChoiceCard({
  icon: Icon,
  title,
  description,
  selected,
  disabled,
  onSelect,
}: ChoiceCardProps) {
  const isRadio = selected !== undefined;
  return (
    <button
      type="button"
      className={styles.card}
      data-selected={selected || undefined}
      data-variant={isRadio ? "radio" : "action"}
      role={isRadio ? "radio" : undefined}
      aria-checked={isRadio ? selected : undefined}
      disabled={disabled}
      onClick={onSelect}
    >
      <span className={styles.radio} aria-hidden="true" />
      <span className={styles.body}>
        <span className={styles.title}>
          <Icon size={16} aria-hidden="true" />
          {title}
        </span>
        <span className={styles.description}>{description}</span>
      </span>
    </button>
  );
}
