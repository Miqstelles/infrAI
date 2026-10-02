import * as React from 'react';
export interface CodeBlockProps {
  code: string;
  /** Nome do arquivo no cabeçalho (ex.: "main.tf") */
  filename?: string;
  language?: string;
  copyable?: boolean;
  maxHeight?: number;
  style?: React.CSSProperties;
}
export function CodeBlock(props: CodeBlockProps): JSX.Element;
