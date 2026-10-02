import * as React from 'react';
/**
 * Marca infrAI: nuvem fatiada + logotipo "infrAI".
 * @startingPoint section="Marca" subtitle="Logo infrAI em todas as variações" viewport="700x260"
 */
export interface LogoProps {
  /** full = nuvem + nome; mark = apenas a nuvem (ícone, favicon, avatar) */
  variant?: 'full' | 'mark';
  /** default = fundo claro; inverse = fundo escuro; mono = herda currentColor */
  tone?: 'default' | 'inverse' | 'mono';
  /** Altura da nuvem em px. O nome acompanha a 72%. */
  size?: number;
  /** Destaca "AI" na cor da marca. Default true. */
  highlightAI?: boolean;
  style?: React.CSSProperties;
}
export function Logo(props: LogoProps): JSX.Element;
