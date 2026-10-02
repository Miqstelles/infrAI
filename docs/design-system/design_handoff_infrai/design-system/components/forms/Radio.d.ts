export interface RadioProps {
  checked?: boolean;
  onChange?: (checked: true) => void;
  label?: string;
  description?: string;
  disabled?: boolean;
  /** Renderiza como cartão selecionável (escolha de ponto de partida, faixa de público) */
  card?: boolean;
  style?: React.CSSProperties;
}
export function Radio(props: RadioProps): JSX.Element;
