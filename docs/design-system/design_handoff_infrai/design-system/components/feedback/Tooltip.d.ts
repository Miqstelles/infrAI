import * as React from 'react';
export interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: 'top' | 'bottom';
  defaultOpen?: boolean;
}
export function Tooltip(props: TooltipProps): JSX.Element;
