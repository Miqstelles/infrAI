import * as React from 'react';
export interface SelectOption { value: string; label: string; }
export interface SelectProps {
  label?: string;
  hint?: string;
  options: Array<SelectOption | string>;
  value?: string;
  defaultValue?: string;
  placeholder?: string;
  onChange?: (value: string, e: React.ChangeEvent) => void;
  disabled?: boolean;
  style?: React.CSSProperties;
}
export function Select(props: SelectProps): JSX.Element;
