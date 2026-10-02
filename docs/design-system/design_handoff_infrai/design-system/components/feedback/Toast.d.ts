import * as React from 'react';
export interface ToastProps {
  tone?: 'success' | 'danger' | 'warning' | 'info' | 'neutral';
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  onClose?: () => void;
  style?: React.CSSProperties;
}
export function Toast(props: ToastProps): JSX.Element;
