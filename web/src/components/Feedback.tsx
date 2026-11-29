import type { ReactNode } from 'react';
import { Icon } from './Icon';

export function Loading({ text = 'جارٍ تحميل البيانات…' }: { text?: string }) {
  return <div className="card" aria-busy="true">
    <p role="status" className="subtle small">{text}</p>
    <div className="skeleton" aria-hidden="true"><span /><span /><span /></div>
  </div>;
}

export function Notice({ kind, children }: { kind: 'error' | 'success'; children: ReactNode }) {
  return <div className={`message ${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
    <Icon name={kind === 'error' ? 'caution' : 'check'} />
    <div>{children}</div>
  </div>;
}

export function Retry({ text, retry }: { text: string; retry: () => void }) {
  return <div className="card empty">
    <Notice kind="error"><strong>تعذّر تحميل البيانات</strong>{text}</Notice>
    <button className="button secondary" type="button" onClick={retry}>حاول مرة أخرى</button>
  </div>;
}
