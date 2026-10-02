import * as React from 'react';
/**
 * Contêiner de conteúdo com borda fina e raio 14px (eco do arredondamento da nuvem).
 * @startingPoint section="Exibição" subtitle="Card, Badge, Tag e CodeBlock" viewport="700x440"
 */
export interface CardProps {
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Elementos à direita do título (IconButton, Badge) */
  actions?: React.ReactNode;
  children?: React.ReactNode;
  padding?: number;
  /** Hover com sombra; use em listas clicáveis */
  interactive?: boolean;
  /** Borda terracota + halo; use em opções escolhidas */
  selected?: boolean;
  onClick?: () => void;
  style?: React.CSSProperties;
}
export function Card(props: CardProps): JSX.Element;
