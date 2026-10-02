import * as React from 'react';
/**
 * Botão de ação. Um primary por área de tela.
 * @startingPoint section="Ações" subtitle="Botões primary, secondary, ghost, dark e danger" viewport="700x300"
 */
export interface ButtonProps {
  variant?: 'primary' | 'secondary' | 'ghost' | 'dark' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  /** Nome de ícone Lucide (ex.: "download") */
  iconLeft?: string;
  iconRight?: string;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  type?: 'button' | 'submit';
  onClick?: (e: React.MouseEvent) => void;
  children?: React.ReactNode;
  style?: React.CSSProperties;
}
export function Button(props: ButtonProps): JSX.Element;
