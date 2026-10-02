import { useId, type CSSProperties } from "react";
import styles from "./logo.module.css";

type CloudMarkProps = Readonly<{
  size?: number;
  className?: string | undefined;
  style?: CSSProperties | undefined;
  title?: string | undefined;
}>;

/**
 * The sliced cloud: two circles and a rounded base cut by two horizontal
 * bands. The bands are masked out, so the mark works on any background.
 */
export function CloudMark({
  size = 26,
  className,
  style,
  title,
}: CloudMarkProps) {
  const maskId = `infrai-cloud-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className ? `${styles.mark} ${className}` : styles.mark}
      style={style}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      <defs>
        <mask id={maskId}>
          <rect width="64" height="64" fill="#fff" />
          <rect x="4" y="33" width="56" height="3.5" fill="#000" />
          <rect x="4" y="41" width="56" height="3.5" fill="#000" />
        </mask>
      </defs>
      <g mask={`url(#${maskId})`} fill="currentColor">
        <circle cx="22" cy="32" r="12" />
        <circle cx="37" cy="25" r="15" />
        <rect x="6" y="32" width="52" height="18" rx="9" />
      </g>
    </svg>
  );
}

type WordmarkProps = Readonly<{
  size?: number;
  tone?: "default" | "inverse";
  className?: string | undefined;
}>;

/** "infr" + "AI" in Sora 600, with AI in the brand color. */
export function Wordmark({
  size = 19,
  tone = "default",
  className,
}: WordmarkProps) {
  return (
    <span
      className={[styles.wordmark, className].filter(Boolean).join(" ")}
      data-tone={tone}
      style={{ fontSize: size }}
    >
      infr<span className={styles.ai}>AI</span>
    </span>
  );
}

type LogoProps = Readonly<{
  markSize?: number;
  textSize?: number;
  tone?: "default" | "inverse";
  className?: string | undefined;
}>;

export function Logo({
  markSize = 26,
  textSize = 19,
  tone = "default",
  className,
}: LogoProps) {
  return (
    <span
      className={[styles.logo, className].filter(Boolean).join(" ")}
      data-tone={tone}
      role="img"
      aria-label="infrAI"
    >
      <CloudMark size={markSize} />
      <Wordmark size={textSize} tone={tone} />
    </span>
  );
}
