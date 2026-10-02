import * as React from 'react';
export interface TagProps {
  /** Ícone Lucide */
  icon?: string;
  children?: React.ReactNode;
  onRemove?: () => void;
  selected?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
}
export function Tag(props: TagProps): JSX.Element;
