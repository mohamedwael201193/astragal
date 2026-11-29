import { useState } from 'react';
import { Bone } from './Bone';
import { EXPLORER_TX, Tag } from '../lib/labels';
import { hexToBytes, throwOf } from '../lib/throw';

/**
 * ThrowLedger — the three recorded RandProbe throws as a ledger (hero).
 * One row per snap tx: four small bones (faces read from the tx hash),
 * block, truncated tx link. Hover a bone to read the byte that set its
 * face. All data is recorded (snapshot.json); nothing is invented, nothing
 * is live yet — the header says so.
 */
export function ThrowLedger({ txs }: { txs: Array<{ block: number; tx: string }> }) {
  const [hovered, setHovered] = useState<{ row: number; byte: number } | null>(null);
  const throws = txs.map((t) => throwOf(hexToBytes(t.tx)));
  return (
    <div className="ag-card" style={{ textAlign: 'left', margin: '32px 0 0', maxWidth: 880 }}>
      {/* Widened + left-anchored (parent harsh review #1): at 720px centred
          the ledger read as a narrow island in dark space. */}
      <p className="ag-mono" style={{ margin: '0 0 4px', color: 'var(--ag-slate)' }}>
        <Tag kind="RECORDED" title="Recorded snapshot — three mined RandProbe transactions" />{' '}
        three recorded throws — one per snap tx · the mosaic above is 96 bytes from the same three transactions
      </p>
      <ol style={{ listStyle: 'none', padding: 0, margin: 0 }}>
        {txs.map((t, row) => (
          <li
            key={t.tx}
            style={{
              display: 'flex',
              gap: 16,
              alignItems: 'center',
              flexWrap: 'wrap',
              padding: '14px 0',
              borderTop: row === 0 ? 'none' : '1px solid var(--ag-line)',
            }}
          >
            <span style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 44px)', gap: 8 }}>
              {throws[row].faces.map((face, i) => (
                <Bone
                  key={i}
                  face={face}
                  index={i}
                  landed
                  onHover={() => setHovered({ row, byte: i })}
                  onLeave={() => setHovered(null)}
                />
              ))}
            </span>
            <span style={{ flex: 1, minWidth: 220 }}>
              <strong>{throws[row].faces.join(' · ')}</strong> — {throws[row].venus ? 'Venus' : 'not Venus'} · block{' '}
              {t.block.toLocaleString()}
              <br />
              <a className="ag-mono ag-addr" href={EXPLORER_TX(t.tx)} target="_blank" rel="noreferrer" style={{ overflowWrap: 'anywhere' }}>
                {t.tx.slice(0, 12)}…{t.tx.slice(-6)}
              </a>
            </span>
          </li>
        ))}
      </ol>
      <p aria-live="polite" className="ag-mono" style={{ minHeight: 20, margin: '8px 0 0' }}>
        {hovered !== null
          ? `tx ${hovered.row + 1} · byte #${hovered.byte} · 0x${hexToBytes(txs[hovered.row].tx)[hovered.byte]
              .toString(16)
              .padStart(2, '0')} · face ${throws[hovered.row].faces[hovered.byte]}`
          : 'Hover a bone to read the byte that set its face.'}
      </p>
    </div>
  );
}
