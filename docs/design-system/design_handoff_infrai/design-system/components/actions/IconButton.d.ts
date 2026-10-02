import * as React from 'react';
export interface IconButtonProps {
  /** Nome de ícone Lucide */
  icon: string;
  /** Rótulo acessível (aria-label + title) */
  label: string;
  variant?: 'ghost' | 'secondary' | 'primary';
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  style?: React.CSSProperties;
}
export function IconButton(props: IconButtonProps): JSX.Element;
