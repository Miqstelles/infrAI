export interface StepperProps {
  /** Rótulos das etapas */
  steps: string[];
  /** Índice da etapa atual (0-based) */
  current: number;
  style?: React.CSSProperties;
}
export function Stepper(props: StepperProps): JSX.Element;
