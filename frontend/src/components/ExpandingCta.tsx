import { motion, useScroll, useTransform } from 'framer-motion';
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { Rise } from './bits';
import { Lattice } from './Lattice';

/** Expanding inset CTA: ochre card grows marginInline 5% -> 0%, radius
 *  40 -> 0 on scroll, over a lattice canvas. */
export function ExpandingCta() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'start start'] });
  const inset = useTransform(scrollYProgress, [0, 0.85], ['5%', '0%']);
  const radius = useTransform(scrollYProgress, [0, 0.85], [40, 0]);
  return (
    <section ref={ref} style={{ paddingBlock: 48 }}>
      <motion.div
        className="ag-dark"
        style={{ marginInline: inset, borderRadius: radius, position: 'relative', overflow: 'hidden', background: 'var(--ag-ochre)' }}
        data-dark
      >
        <div style={{ position: 'absolute', inset: 0 }}>
          <Lattice variant="dark" spacing={30} intensity={0.9} scrollFollow={false} />
        </div>
        <div className="ag-wrap" style={{ position: 'relative', paddingBlock: 72, textAlign: 'center' }}>
          <Rise as="h2" className="ag-h2" text="Add your randomness." />
          <p style={{ maxWidth: 560, margin: '16px auto 28px', fontSize: 18 }}>
            One tap from your phone. Your key never leaves this device, and your term is in the finalized value.
          </p>
          <Link className="ag-btn" to="/add" style={{ borderColor: '#f1ead9', color: '#f1ead9' }}>
            <span>Add your randomness</span>
            <span className="ag-btn__arrow" aria-hidden>→</span>
          </Link>
        </div>
      </motion.div>
    </section>
  );
}
