import * as React from 'react';
/**
 * Janela modal para confirmações e formulários curtos.
 * @startingPoint section="Feedback" subtitle="Dialog, Toast e Tooltip" viewport="700x360"
 */
export interface DialogProps {
  open?: boolean;
  title: React.ReactNode;
  description?: React.ReactNode;
  children?: React.ReactNode;
  /** Botões alinhados à direita */
  footer?: React.ReactNode;
  onClose?: () => void;
  width?: number;
  /** Renderiza sem overlay (para documentação) */
  inline?: boolean;
}
export function Dialog(props: DialogProps): JSX.Element | null;
