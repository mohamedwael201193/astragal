import { motion, useScroll, useTransform, type MotionValue } from 'framer-motion';
import { useRef } from 'react';

function ShatterFrag({ frag, progress, index, total }: { frag: string; progress: MotionValue<number>; index: number; total: number }) {
  const start = index / total;
  const end = start + 1 / total;
  const y = useTransform(progress, [start, end], [0, -60 - (index % 5) * 22]);
  const opacity = useTransform(progress, [start, end], [1, 0]);
  const rotate = useTransform(progress, [start, end], [0, (index % 2 ? -1 : 1) * (30 + (index % 7) * 9)]);
  return (
    <motion.span className="ag-shatter-bit" style={{ y, opacity, rotate, whiteSpace: 'pre' }}>
      {frag}
    </motion.span>
  );
}

/**
 * Shatter — the legacy-vs-beacon contrast. Left (dark, brittle): the
 * `BLOCKHASH = 0x0000…0000` string scatters as the user scrolls
 * (transform/opacity only). Right (ochre, steady): the beacon value card
 * holds. Reduced motion: legacy string renders whole, no scatter.
 *
 * C-6: the first version scattered per CHARACTER (22 chars x 3 motion
 * values = 66 style updates per scroll frame). The string now scatters in
 * 4-char fragments (6 fragments x 3 = 18) — the same falling-apart read,
 * a third of the per-frame cost.
 */
export function Shatter({ legacy, steady }: { legacy: string; steady: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const frags: string[] = [];
  for (let i = 0; i < legacy.length; i += 4) frags.push(legacy.slice(i, i + 4));
  return (
    <div ref={ref} className="ag-grid ag-grid--2" style={{ alignItems: 'stretch' }}>
      <div className="ag-card ag-dark" data-dark>
        <p style={{ color: '#a59e8f', marginTop: 0 }}>The old way — inside a real transaction</p>
        <p className="ag-mono" style={{ fontSize: 15, lineHeight: 1.9, margin: 0 }} aria-label={legacy}>
          {frags.map((f, i) => (
            <ShatterFrag key={i} frag={f} progress={scrollYProgress} index={i} total={frags.length} />
          ))}
        </p>
        <p style={{ color: '#a59e8f' }}>BLOCKHASH returns zero. PREVRANDAO is a constant. Any draw built on them is decided before it is drawn.</p>
      </div>
      <div className="ag-card" style={{ borderColor: 'var(--ag-ochre)', borderWidth: 2 }}>
        <p style={{ color: 'var(--ag-slate)', marginTop: 0 }}>The beacon — one value, many parties</p>
        <p className="ag-mono" style={{ fontSize: 15, lineHeight: 1.9, margin: 0, overflowWrap: 'anywhere' }}>
          {steady}
        </p>
        <p>
          Five bonded keepers, three-of-five shares, one honest anchor. An aborting anchor is reconstructed and the
          output is unchanged.
        </p>
      </div>
    </div>
  );
}
