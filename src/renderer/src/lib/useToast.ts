/** Short messages at the bottom of the window: errors stay 5 s, information 3.5 s. */
import { useCallback, useState } from 'react';

export interface Toast {
  msg: string;
  kind: 'error' | 'info';
}

export function useToast() {
  const [toast, setToast] = useState<Toast | null>(null);
  const showToast = useCallback((msg: string, kind: 'error' | 'info') => {
    const t = { msg, kind };
    setToast(t);
    window.setTimeout(() => setToast((cur) => (cur === t ? null : cur)), kind === 'error' ? 5000 : 3500);
  }, []);
  const showError = useCallback((msg: string) => showToast(msg, 'error'), [showToast]);
  const showInfo = useCallback((msg: string) => showToast(msg, 'info'), [showToast]);
  return { toast, showError, showInfo };
}
