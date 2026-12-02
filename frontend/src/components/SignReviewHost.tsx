import { useEffect, useRef, useState } from 'react';

/**
 * SignReviewHost — review-before-sign sheet (patterns.md §4). Intercepts
 * every signing action with an accessible modal/bottom sheet:
 * plain-English Key/Value rows, collapsed <details> with the exact raw
 * digest/payload + copy button, Escape / scrim cancels, focus on confirm.
 */
export interface ReviewRow {
  key: string;
  value: string;
  critical?: boolean;
}

export function SignReviewSheet({
  title,
  rows,
  raw,
  onConfirm,
  onCancel,
  hideConfirm,
  blocked,
}: {
  title: string;
  rows: ReviewRow[];
  raw: string;
  onConfirm: () => void;
  onCancel: () => void;
  /** When there is nothing to sign (e.g. no open round), the confirm
   *  button is hidden entirely — a "Sign and send" that signs nothing is
   *  a fake action. The sheet is then review-only with a Close button. */
  hideConfirm?: boolean;
  /** Set when the action can no longer be sent (e.g. its window closed):
   *  the confirm button is replaced by this reason. */
  blocked?: string;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onCancel]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      style={{ position: 'fixed', inset: 0, zIndex: 100, background: 'rgba(23,19,15,0.55)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="ag-card" style={{ width: '100%', maxWidth: 560, borderRadius: '24px 24px 0 0', maxHeight: '86vh', overflow: 'auto' }}>
        <h2 style={{ marginTop: 0 }}>{title}</h2>
        <dl>
          {rows.map((r) => (
            <div key={r.key} style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '8px 0', borderBottom: '1px solid var(--ag-line)' }}>
              <dt style={{ color: 'var(--ag-slate)' }}>{r.key}</dt>
              <dd style={{ margin: 0, fontWeight: r.critical ? 700 : 400, textAlign: 'right', overflowWrap: 'anywhere' }}>{r.value}</dd>
            </div>
          ))}
        </dl>
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>Exact digest / payload</summary>
          <pre className="ag-mono" style={{ whiteSpace: 'pre-wrap', background: 'var(--ag-paper)', padding: 12, borderRadius: 12 }}>
            {raw}
          </pre>
          <button
            type="button"
            className="ag-btn"
            onClick={() => {
              navigator.clipboard?.writeText(raw).catch(() => undefined);
              setCopied(true);
            }}
          >
            <span>{copied ? 'Copied' : 'Copy payload'}</span>
          </button>
        </details>
        {blocked && (
          <p role="alert" className="ag-err" data-testid="review-blocked" style={{ marginTop: 16 }}>
            {blocked}
          </p>
        )}
        <div style={{ display: 'flex', gap: 12, marginTop: 20 }}>
          {!hideConfirm && !blocked && (
            <button type="button" className="ag-btn ag-btn--primary" data-testid="confirm-approve" ref={confirmRef} onClick={onConfirm}>
              <span>Sign and send</span>
            </button>
          )}
          <button type="button" className="ag-btn" data-testid="review-close" onClick={onCancel}>
            <span>{hideConfirm || blocked ? 'Close' : 'Cancel'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
