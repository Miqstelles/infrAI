import type { ReactNode } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import { CloudMark, Logo } from "../brand/logo";
import { ThemeToggle } from "../ui/theme-toggle";
import styles from "./flow-header.module.css";

type FlowHeaderProps = Readonly<{
  /** "full" shows the wordmark, "mark" only the cloud. */
  brand?: "full" | "mark";
  children?: ReactNode;
  exitLabel: string;
  exitIcon?: boolean;
  onExit: () => void;
}>;

export function FlowHeader({
  brand = "full",
  children,
  exitLabel,
  exitIcon = false,
  onExit,
}: FlowHeaderProps) {
  return (
    <header className={styles.header} data-brand={brand}>
      <Link
        href="/"
        className={styles.brand}
        aria-label="infrAI, voltar ao início"
      >
        {brand === "full" ? <Logo /> : <CloudMark size={26} />}
      </Link>
      <div className={styles.center}>{children}</div>
      <div className={styles.actions}>
        <ThemeToggle />
        <button type="button" className={styles.exit} onClick={onExit}>
          {exitIcon ? <X size={16} aria-hidden="true" /> : null}
          {exitLabel}
        </button>
      </div>
    </header>
  );
}
