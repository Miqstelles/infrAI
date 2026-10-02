import * as React from 'react';
/**
 * Abas de navegação em linha ou em pílula.
 * @startingPoint section="Navegação" subtitle="Tabs e Stepper do formulário guiado" viewport="700x260"
 */
export interface TabItem { id: string; label: string; count?: number; }
export interface TabsProps {
  items: TabItem[];
  value: string;
  onChange?: (id: string) => void;
  variant?: 'underline' | 'pill';
  style?: React.CSSProperties;
}
export function Tabs(props: TabsProps): JSX.Element;
