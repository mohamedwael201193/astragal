import { motion, useScroll, useTransform, type MotionValue } from 'framer-motion';
import { useRef } from 'react';

function ShatterChar({ c, progress, index, total }: { c: string; progress: MotionValue<number>; index: number; total: number }) {
  const start = index / total;
  const end = start + 1 / total;
  const y = useTransform(progress, [start, end], [0, -60 - (index % 5) * 22]);
  const opacity = useTransform(progress, [start, end], [1, 0]);
  const rotate = useTransform(progress, [start, end], [0, (index % 2 ? -1 : 1) * (30 + (index % 7) * 9)]);
  return (
    <motion.span className="ag-shatter-bit" style={{ y, opacity, rotate }}>
      {c === ' ' ? ' ' : c}
    </motion.span>
  );
}

/**
 * Shatter — the legacy-vs-beacon contrast. Left (dark, brittle): the
 * `BLOCKHASH = 0x0000…0000` string scatters character by character as the
 * user scrolls (transform/opacity only). Right (ochre, steady): the beacon
 * value card holds. Reduced motion: legacy string renders whole, no scatter.
 */
export function Shatter({ legacy, steady }: { legacy: string; steady: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'end start'] });
  const chars = legacy.split('');
  return (
    <div ref={ref} className="ag-grid ag-grid--2" style={{ alignItems: 'stretch' }}>
      <div className="ag-card ag-dark" data-dark>
        <p style={{ color: '#a59e8f', marginTop: 0 }}>The old way — inside a real transaction</p>
        <p className="ag-mono" style={{ fontSize: 15, lineHeight: 1.9, margin: 0 }} aria-label={legacy}>
          {chars.map((c, i) => (
            <ShatterChar key={i} c={c} progress={scrollYProgress} index={i} total={chars.length} />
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
