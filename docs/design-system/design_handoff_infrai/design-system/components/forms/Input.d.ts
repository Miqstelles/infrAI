import * as React from 'react';
/**
 * Campo de texto com rótulo, dica e erro. Suporta multiline para descrições de produto.
 * @startingPoint section="Formulários" subtitle="Input, Select, Checkbox, Radio e Switch" viewport="700x420"
 */
export interface InputProps {
  label?: string;
  hint?: string;
  error?: string;
  /** Ícone Lucide à esquerda */
  icon?: string;
  placeholder?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string, e: React.ChangeEvent) => void;
  type?: string;
  /** Usa IBM Plex Mono (URLs de repositório, nomes de branch) */
  mono?: boolean;
  multiline?: boolean;
  rows?: number;
  disabled?: boolean;
  style?: React.CSSProperties;
}
export function Input(props: InputProps): JSX.Element;
