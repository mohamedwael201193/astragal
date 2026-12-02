import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { RouteMast } from '../components/RouteMast';
import { Stepper, type StepView } from '../components/Stepper';
import {
  coreGate,
  CORE_FROM_BLOCK,
  headBlock,
  parseAccount,
  pqcKeyStatus,
  roundInfo,
  scanContributions,
  toQor1,
  type Contribution,
  type KeyStatus,
  type RoundInfo,
} from '../lib/account';
import { PROOF_TX } from '../lib/labels';

/**
 * /account — paste any account, no wallet: the core's own key gate, then every
 * round this account put entropy into, each with its proof and a recompute link.
 * Three steps, each a real chain read with real progress.
 */

const SAMPLES: Array<[string, string]> = [
  ['A QoreX wallet that joined rounds', 'qor1m9rrmauflh7lkgh2fnpp3q5ggs7vlkf6xz76j6'],
  ['The bonded anchor', '0x00631C02180B765846C1be71E1B58Bf5AC92688c'],
];

const short = (h: string) => `${h.slice(0, 10)}…${h.slice(-4)}`;

type Phase = 'idle' | 'key' | 'scan' | 'match' | 'done' | 'fail';

export default function Account() {
  const [params, setParams] = useSearchParams();
  const [input, setInput] = useState(params.get('a') ?? '');
  const [inputErr, setInputErr] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [failAt, setFailAt] = useState<Phase | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [acct, setAcct] = useState<`0x${string}` | null>(null);
  const [key, setKey] = useState<KeyStatus | null>(null);
  const [prog, setProg] = useState<{ done: number; total: number; head: number } | null>(null);
  const [contribs, setContribs] = useState<Contribution[] | null>(null);
  const [rounds, setRounds] = useState<Map<number, RoundInfo> | null>(null);
  const runId = useRef(0);

  const run = useCallback(async (raw: string) => {
    let evm: `0x${string}`;
    try {
      evm = parseAccount(raw);
    } catch (e) {
      // A bad address clears the previous account's results, so nothing on
      // screen can be read as belonging to the address just typed.
      runId.current += 1;
      setInputErr(e instanceof Error ? e.message : String(e));
      setErr(null);
      setFailAt(null);
      setAcct(null);
      setKey(null);
      setProg(null);
      setContribs(null);
      setRounds(null);
      setPhase('idle');
      return;
    }
    const id = ++runId.current;
    setInputErr(null);
    setErr(null);
    setFailAt(null);
    setAcct(evm);
    setKey(null);
    setProg(null);
    setContribs(null);
    setRounds(null);
    setParams({ a: raw.trim() }, { replace: true });
    let at: Phase = 'key';
    try {
      setPhase('key');
      const k = await pqcKeyStatus(evm);
      if (id !== runId.current) return;
      setKey(k);
      at = 'scan';
      setPhase('scan');
      const head = await headBlock();
      const found = await scanContributions(evm, head, (done, total) => {
        if (id === runId.current) setProg({ done, total, head });
      });
      if (id !== runId.current) return;
      setContribs(found);
      at = 'match';
      setPhase('match');
      const info = await roundInfo(found.map((c) => c.round));
      if (id !== runId.current) return;
      setRounds(info);
      setPhase('done');
    } catch (e) {
      if (id !== runId.current) return;
      setErr(e instanceof Error ? e.message : String(e));
      setFailAt(at);
      setPhase('fail');
    }
  }, [setParams]);

  useEffect(() => {
    const a = params.get('a');
    if (a) void run(a);
    // run once for a deep link
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const st = (p: Phase): StepView['state'] => {
    const order: Phase[] = ['key', 'scan', 'match'];
    if (phase === 'idle') return p === 'key' ? 'wait' : 'idle';
    if (phase === 'fail') {
      const fi = order.indexOf(failAt ?? 'key');
      const pi = order.indexOf(p);
      return pi < fi ? 'done' : pi === fi ? 'fail' : 'idle';
    }
    if (phase === 'done') return 'done';
    const ci = order.indexOf(phase);
    const pi = order.indexOf(p);
    return pi < ci ? 'done' : pi === ci ? 'work' : 'idle';
  };

  const gate = key ? coreGate(key) : null;
  const pct = prog && prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
  const blocks = prog ? prog.head - CORE_FROM_BLOCK + 1 : 0;
  const included = contribs?.filter((c) => c.events.some((e) => /reveal|reconstructed/i.test(e.kind))).length ?? 0;

  const steps: StepView[] = [
    {
      key: 'key',
      title: 'Read the key the way the core reads it',
      state: st('key'),
      detail:
        failAt === 'key' && err ? (
          <p role="alert" className="ag-err">Could not read the key: {err}</p>
        ) : key && gate ? (
          <>
            <dl className="ag-kv ag-mono" data-testid="acct-key">
              <dt>Registered</dt>
              <dd>{String(key.registered)}</dd>
              <dt>Algorithm</dt>
              <dd>{key.algoId === 1 ? '1 · ML-DSA-87' : String(key.algoId)}</dd>
              <dt>Public key</dt>
              <dd>{key.pkLen.toLocaleString('en-US')} bytes</dd>
              <dt>Possession proven</dt>
              <dd>{String(key.possessionProven)}</dd>
            </dl>
            <p data-testid="acct-gate" className={gate.pass ? 'ag-ok' : 'ag-err'} style={{ margin: '10px 0 0' }}>
              {gate.pass ? 'Core gate: PASS. ' : `Core gate: would revert ${gate.error}. `}
              <span style={{ fontWeight: 400, color: 'var(--ag-ink)' }}>{gate.reason}</span>
            </p>
            <p style={{ margin: '6px 0 0', fontSize: 15, color: 'var(--ag-slate)' }}>
              Same checks, same order and same error names as <code className="ag-mono">PqBase._requireSig</code>, read live from the <code className="ag-mono">pqcKeyStatus</code> precompile (0x…0A02).
            </p>
          </>
        ) : phase === 'key' ? (
          <p>Asking the pqcKeyStatus precompile…</p>
        ) : null,
    },
    {
      key: 'scan',
      title: 'Search the core’s whole life for this account',
      state: st('scan'),
      detail:
        prog || failAt === 'scan' ? (
          <>
            <div className="ag-meter" role="progressbar" aria-label="Blocks searched" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} data-testid="acct-progress">
              <span className="ag-meter__bar" style={{ width: `${pct}%` }} />
            </div>
            <p className="ag-mono" style={{ margin: '8px 0 0', fontSize: 15 }}>
              {prog ? `${prog.done} of ${prog.total} block ranges · ${pct}% · blocks ${CORE_FROM_BLOCK.toLocaleString('en-US')}–${prog.head.toLocaleString('en-US')} (${blocks.toLocaleString('en-US')} blocks)` : ''}
            </p>
            {failAt === 'scan' && err && <p role="alert" className="ag-err">The search stopped: {err}</p>}
            {contribs && (
              <p data-testid="acct-found" style={{ margin: '6px 0 0' }}>
                {contribs.length === 0
                  ? 'No commit or reveal from this account on the live core.'
                  : `${contribs.length} round${contribs.length === 1 ? '' : 's'} with this account’s entropy.`}
              </p>
            )}
          </>
        ) : null,
    },
    {
      key: 'match',
      title: 'Read each round’s status and value from the chain',
      state: st('match'),
      detail:
        failAt === 'match' && err ? (
          <p role="alert" className="ag-err">Could not read the rounds from the chain: {err}</p>
        ) : contribs && rounds ? (
          contribs.length === 0 ? (
            <p>Nothing to match. {gate?.pass ? 'This key can join the next round from Add.' : ''}</p>
          ) : (
            <p data-testid="acct-summary">
              Revealed or reconstructed in {included} of {contribs.length} round{contribs.length === 1 ? '' : 's'}: in those, this account’s secret is one of the terms XORed into the value.
            </p>
          )
        ) : null,
    },
  ];

  return (
    <main className="ag-wrap" style={{ paddingBlock: 48 }}>
      <RouteMast art="verify">
        <h1 className="ag-h1" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>Is my entropy in the beacon?</h1>
        <p className="ag-lead">
          No wallet needed. Paste any QoreChain account. The page reads its post-quantum key exactly as the core does, then finds every round it committed to and shows whether its secret went into the final value. All live, from Diana.
        </p>
      </RouteMast>

      <section className="ag-card" style={{ marginTop: 24 }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run(input);
          }}
          style={{ display: 'grid', gap: 10 }}
        >
          <label htmlFor="acct-input" style={{ fontWeight: 650 }}>Account (0x… or qor1…)</label>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input
              id="acct-input"
              data-testid="acct-input"
              className="ag-input ag-mono"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="qor1… or 0x…"
              autoComplete="off"
              spellCheck={false}
              style={{ flex: '1 1 320px', minWidth: 0 }}
            />
            <button type="submit" className="ag-btn ag-btn--primary" data-testid="acct-run" disabled={phase === 'key' || phase === 'scan' || phase === 'match'}>
              <span>{phase === 'key' || phase === 'scan' || phase === 'match' ? 'Reading the chain…' : 'Check account'}</span>
            </button>
          </div>
          {inputErr && <p role="alert" className="ag-err" data-testid="acct-input-err" style={{ margin: 0 }}>{inputErr}</p>}
          <p style={{ margin: 0, fontSize: 15, color: 'var(--ag-slate)' }}>
            Try:{' '}
            {SAMPLES.map(([label, a], i) => (
              <span key={a}>
                {i > 0 && ' · '}
                <button type="button" className="ag-linkbtn" data-testid={`acct-sample-${i}`} onClick={() => { setInput(a); void run(a); }}>{label}</button>
              </span>
            ))}
          </p>
        </form>
        {acct && (
          <p className="ag-mono" style={{ margin: '12px 0 0', fontSize: 15, overflowWrap: 'anywhere' }} data-testid="acct-forms">
            {toQor1(acct)} · {acct}
          </p>
        )}
        <Stepper steps={steps} label="Account check progress" />
      </section>

      {contribs && contribs.length > 0 && (
        <section className="ag-card" style={{ marginTop: 24 }} data-testid="acct-rounds">
          <h2 className="ag-h2" style={{ margin: 0, fontSize: 'clamp(24px, 3vw, 32px)' }}>Rounds with this account’s entropy</h2>
          <ol style={{ listStyle: 'none', padding: 0, margin: '16px 0 0', display: 'grid', gap: 12 }}>
            {contribs.map((c) => {
              const r = rounds?.get(c.round);
              const fin = r?.status === 'Finalized';
              const inValue = c.events.some((e) => /reveal|reconstructed/i.test(e.kind));
              return (
                <li key={c.round} className="ag-acct-row" style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 12px', alignItems: 'baseline', justifyContent: 'space-between' }}>
                    <strong>Round {c.round}</strong>
                    <span className={fin && inValue ? 'ag-ok' : ''} style={{ fontSize: 15 }}>
                      {r ? r.status : rounds ? 'not in the round list' : 'reading…'}
                      {fin && inValue ? ' · in the value' : fin ? ' · committed, not revealed' : ''}
                    </span>
                  </div>
                  <p className="ag-mono" style={{ margin: '6px 0 0', fontSize: 15, overflowWrap: 'anywhere' }}>
                    {c.events.map((e, i) => (
                      <span key={e.tx + i}>
                        {i > 0 && ' · '}
                        {e.kind} <Link className="ag-tap" to={PROOF_TX(e.tx)}>{short(e.tx)}</Link>
                      </span>
                    ))}
                  </p>
                  {fin && r?.value && (
                    <p className="ag-mono" style={{ margin: '6px 0 0', fontSize: 15, overflowWrap: 'anywhere' }}>
                      value {short(r.value)} · <Link className="ag-tap" to={`/verify?round=${c.round}`}>Recompute it in this browser</Link>
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </main>
  );
}
