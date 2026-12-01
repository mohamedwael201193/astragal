import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SignReviewSheet } from './SignReviewHost';
import {
  qorexCanSign,
  qorexConnect,
  qorexNative,
  qorexSignCheck,
  readShield,
  type QoreXResult,
} from '../lib/qorex';
import { LIVE_CORE, PROOF_TX, Tag, shortHash } from '../lib/labels';
import {
  API_BASE,
  commitGuest,
  createMnemonic,
  forgetLegacySecret,
  forgetMnemonic,
  hasLegacySecret,
  identityOf,
  isValidMnemonic,
  loadContribution,
  normaliseMnemonic,
  pqcKeyStatus,
  readLatestRound,
  registerIdentity,
  revealGuest,
  runLocalLabRound,
  storeMnemonic,
  storedMnemonic,
  type Contribution,
  type Identity,
  type KeyStatus,
  type LocalLabRound,
  type RegisterProgress,
  type RoundSnapshot,
} from '../lib/guest';

/**
 * GuestFlow — the real visitor flow on /add: key → register → contribute.
 *
 * Every number on this component comes from a live read: the key registry
 * precompile, the backend's chain snapshots, the broadcast response. Nothing
 * is simulated, and every button that cannot do its real job is disabled with
 * the plain reason next to it.
 *
 * The key is a 12-word BIP39 mnemonic made (or imported) in this browser and
 * stored in localStorage so the reveal survives a reload — the page says that
 * in plain words. The secret of a pending commit is written to IndexedDB
 * before the commit request leaves.
 */

const POLL_MS = 10_000;
const BLOCK_SECONDS = 1.46; // measured on Diana: 100 blocks in 146 s (2026-11-29)

function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function blocksToTime(blocks: number): string {
  if (blocks <= 0) return 'now';
  const s = Math.round(blocks * BLOCK_SECONDS);
  if (s < 60) return `~${s} s`;
  return `~${Math.floor(s / 60)} min ${s % 60} s`;
}

function Words({ words }: { words: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <ol
        className="ag-mono"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 6, padding: 0, margin: '8px 0 12px', listStyle: 'none' }}
      >
        {words.split(' ').map((w, i) => (
          <li key={`${i}-${w}`} style={{ background: 'var(--ag-paper)', border: '1px solid var(--ag-line)', borderRadius: 8, padding: '4px 8px' }}>
            <span style={{ color: 'var(--ag-slate)' }}>{i + 1}.</span> {w}
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="ag-btn"
        data-testid="add-copy-words"
        onClick={() => {
          navigator.clipboard?.writeText(words).then(
            () => setCopied(true),
            () => setCopied(false),
          );
        }}
      >
        <span>{copied ? 'Copied' : 'Copy the 12 words'}</span>
      </button>
    </div>
  );
}

export function GuestFlow() {
  const [mnemonic, setMnemonic] = useState<string | null>(() => storedMnemonic());
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [deriveErr, setDeriveErr] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importErr, setImportErr] = useState<string | null>(null);
  const [legacy] = useState<boolean>(() => hasLegacySecret());

  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);
  const [keyErr, setKeyErr] = useState<string | null>(null);
  const [regSteps, setRegSteps] = useState<RegisterProgress[]>([]);
  const [registering, setRegistering] = useState(false);

  const [round, setRound] = useState<RoundSnapshot | null>(null);
  const [roundErr, setRoundErr] = useState<string | null>(null);
  const [contribution, setContribution] = useState<Contribution | null>(null);
  const [busy, setBusy] = useState<'commit' | 'reveal' | null>(null);
  const [flowMsg, setFlowMsg] = useState<{ kind: 'ok' | 'err' | 'info'; text: string; tx?: string } | null>(null);
  const [review, setReview] = useState(false);

  // QoreX: the wallet signs one transaction itself, so the page never holds that key.
  const [qxAddr, setQxAddr] = useState<string | null>(null);
  const [qxBusy, setQxBusy] = useState<'connect' | 'sign' | null>(null);
  const [qxErr, setQxErr] = useState<string | null>(null);
  const [qxResult, setQxResult] = useState<QoreXResult | null>(null);
  const [qxReview, setQxReview] = useState(false);

  const [lab, setLab] = useState<LocalLabRound | null>(null);
  const [labBusy, setLabBusy] = useState(false);
  const revealGuard = useRef<number | null>(null);

  /* ---- derive the account from the phrase (once per phrase) ---- */
  useEffect(() => {
    if (!mnemonic) {
      setIdentity(null);
      return;
    }
    let alive = true;
    setDeriveErr(null);
    identityOf(mnemonic)
      .then((id) => {
        if (alive) setIdentity(id);
      })
      .catch((e) => {
        if (alive) {
          setIdentity(null);
          setDeriveErr(msg(e));
        }
      });
    return () => {
      alive = false;
    };
  }, [mnemonic]);

  /* ---- live key-registry read ---- */
  useEffect(() => {
    if (!identity) {
      setKeyStatus(null);
      return;
    }
    let alive = true;
    pqcKeyStatus(identity.evm)
      .then((s) => {
        if (alive) {
          setKeyStatus(s);
          setKeyErr(null);
        }
      })
      .catch((e) => {
        if (alive) setKeyErr(msg(e));
      });
    return () => {
      alive = false;
    };
  }, [identity]);

  /* ---- round polling (backend chain snapshots, 30 s server cache) ---- */
  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const r = await readLatestRound();
        if (alive) {
          setRound(r);
          setRoundErr(null);
        }
      } catch (e) {
        if (alive) setRoundErr(msg(e));
      }
    };
    void tick();
    const id = setInterval(() => void tick(), POLL_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  /* ---- the saved contribution for the round on screen ---- */
  useEffect(() => {
    if (!identity || !round) {
      setContribution(null);
      return;
    }
    let alive = true;
    loadContribution(round.round, identity.evm)
      .then((c) => {
        if (alive) setContribution(c);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [identity, round]);

  /* ---- reveal automatically when the reveal window opens ---- */
  /* After our own commit or reveal, re-read the round every 4 s for ~40 s so the
     committed / revealed counts catch up with the chain (the backend snapshot
     is cached for 30 s). Real reads only, no local guessing. */
  const catchUpRound = useCallback(() => {
    let n = 0;
    const id = setInterval(() => {
      n += 1;
      readLatestRound().then(setRound).catch(() => undefined);
      if (n >= 10) clearInterval(id);
    }, 4000);
  }, []);

  useEffect(() => {
    if (!identity || !round || !contribution || contribution.revealTx || busy) return;
    if (round.round !== contribution.round) return;
    if (round.asOfBlock < round.commitEnd || round.asOfBlock >= round.ackEnd) return;
    if (revealGuard.current === contribution.round) return;
    revealGuard.current = contribution.round;
    setBusy('reveal');
    revealGuest(identity, contribution.round)
      .then(async (r) => {
        setFlowMsg({ kind: 'ok', text: `Revealed in round ${contribution.round}.`, tx: r.txHash });
        catchUpRound();
        setContribution(await loadContribution(contribution.round, identity.evm));
      })
      .catch((e) => {
        revealGuard.current = null;
        setFlowMsg({ kind: 'err', text: `The automatic reveal failed (${msg(e)}). The button below retries.` });
      })
      .finally(() => setBusy(null));
  }, [identity, round, contribution, busy, catchUpRound]);

  const createKey = useCallback(async () => {
    const phrase = await createMnemonic();
    try {
      storeMnemonic(phrase);
    } catch {
      /* private mode: still usable for this tab */
    }
    setMnemonic(phrase);
    setKeyStatus(null);
    setRegSteps([]);
    setFlowMsg(null);
    setImportOpen(false);
  }, []);

  const importKey = useCallback(async () => {
    const phrase = normaliseMnemonic(importText);
    if (!(await isValidMnemonic(phrase))) {
      setImportErr('That is not a valid BIP39 phrase (check the words and their order).');
      return;
    }
    setImportErr(null);
    try {
      storeMnemonic(phrase);
    } catch {
      /* private mode */
    }
    setMnemonic(phrase);
    setKeyStatus(null);
    setRegSteps([]);
    setFlowMsg(null);
    setImportOpen(false);
    setImportText('');
  }, [importText]);

  const forgetKey = useCallback(() => {
    forgetMnemonic();
    forgetLegacySecret();
    setMnemonic(null);
    setIdentity(null);
    setKeyStatus(null);
    setRegSteps([]);
    setContribution(null);
    setFlowMsg({ kind: 'info', text: 'Key deleted from this browser. A saved phrase still restores it.' });
  }, []);

  const doRegister = useCallback(async () => {
    if (!identity) return;
    setRegistering(true);
    setRegSteps([]);
    setFlowMsg(null);
    try {
      const res = await registerIdentity(identity, (p) => setRegSteps((prev) => [...prev, p]));
      setKeyStatus(res.keyStatus);
      setFlowMsg({
        kind: 'ok',
        text: res.alreadyRegistered ? 'This key was already registered on chain.' : 'Registration confirmed on chain.',
        tx: res.registerTx,
      });
    } catch (e) {
      setFlowMsg({ kind: 'err', text: `Registration failed: ${msg(e)}` });
      setKeyStatus(await pqcKeyStatus(identity.evm).catch(() => null));
    } finally {
      setRegistering(false);
    }
  }, [identity]);

  const doCommit = useCallback(async () => {
    if (!identity || !round) return;
    setReview(false);
    setBusy('commit');
    setFlowMsg(null);
    try {
      const res = await commitGuest(identity, round.round);
      setContribution(res.contribution);
      setFlowMsg({
        kind: 'ok',
        text: `Committed to round ${round.round}. The reveal opens at block ${round.commitEnd.toLocaleString()} and this page sends it automatically.`,
        tx: res.txHash,
      });
      catchUpRound();
    } catch (e) {
      setFlowMsg({ kind: 'err', text: `Commit failed: ${msg(e)}` });
    } finally {
      setBusy(null);
    }
  }, [identity, round, catchUpRound]);

  const doReveal = useCallback(async () => {
    if (!identity || !contribution) return;
    setBusy('reveal');
    setFlowMsg(null);
    try {
      const r = await revealGuest(identity, contribution.round);
      setContribution(await loadContribution(contribution.round, identity.evm));
      setFlowMsg({ kind: 'ok', text: `Revealed in round ${contribution.round}.`, tx: r.txHash });
      catchUpRound();
    } catch (e) {
      setFlowMsg({ kind: 'err', text: `Reveal failed: ${msg(e)}` });
    } finally {
      setBusy(null);
    }
  }, [identity, contribution, catchUpRound]);

  const doLab = useCallback(async () => {
    if (!identity) return;
    setLabBusy(true);
    try {
      setLab(await runLocalLabRound(identity));
    } catch (e) {
      setFlowMsg({ kind: 'err', text: `The local run failed: ${msg(e)}` });
    } finally {
      setLabBusy(false);
    }
  }, [identity]);

  const qxNative = qorexNative();
  const qxMemo = `astragal:qorex-check`;
  const connectQorex = async () => {
    if (!qxNative) return;
    setQxBusy('connect');
    setQxErr(null);
    try {
      setQxAddr(await qorexConnect(qxNative));
    } catch (e) {
      setQxErr(msg(e));
    } finally {
      setQxBusy(null);
    }
  };
  const signSeatWithQorex = async () => {
    if (!qxNative || !qxAddr) return;
    setQxReview(false);
    setQxBusy('sign');
    setQxErr(null);
    setQxResult(null);
    try {
      setQxResult(await qorexSignCheck(qxNative, qxAddr, qxMemo));
    } catch (e) {
      setQxErr(msg(e));
    } finally {
      setQxBusy(null);
    }
  };

  const commitOpen = !!round && round.status === 'Open' && round.asOfBlock < round.commitEnd;
  const revealOpen = !!round && round.asOfBlock >= round.commitEnd && round.asOfBlock < round.ackEnd;
  const registered = !!keyStatus?.registered && !!keyStatus?.possessionProven;

  const roundLine = useMemo(() => {
    if (!round) return null;
    const left = round.commitEnd - round.asOfBlock;
    return (
      <dl className="ag-mono" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: '12px 0 0' }}>
        <dt style={{ color: 'var(--ag-slate)' }}>Round</dt>
        <dd style={{ margin: 0 }}>{round.round} · {round.status}</dd>
        <dt style={{ color: 'var(--ag-slate)' }}>Now / commit closes</dt>
        <dd style={{ margin: 0 }}>
          block {round.asOfBlock.toLocaleString()} / {round.commitEnd.toLocaleString()}
          {round.status === 'Open' && left > 0 ? ` · ${left.toLocaleString()} blocks left (${blocksToTime(left)})` : ''}
        </dd>
        <dt style={{ color: 'var(--ag-slate)' }}>Guests committed / revealed</dt>
        <dd style={{ margin: 0 }}>{round.guestCount} / {round.guestsIncluded}</dd>
        {round.value && (
          <>
            <dt style={{ color: 'var(--ag-slate)' }}>Finalized value</dt>
            <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{round.value}</dd>
          </>
        )}
      </dl>
    );
  }, [round]);

  return (
    <div style={{ marginTop: 24, display: 'grid', gap: 16 }}>
      {/* ---------------- Step 1 — key ---------------- */}
      <section className="ag-card" aria-label="Step 1 — key">
        <h2 style={{ marginTop: 0 }}>
          1 · Your key {identity && <Tag kind="LIVE" title="Derived on this device, readable in the registry" />}
        </h2>
        <p>
          One 12-word phrase becomes one account: an EVM address, a <span className="ag-mono">qor1…</span> address and an
          ML-DSA-87 post-quantum keypair, derived on this device with the QoreChain SDK. The phrase never leaves the
          browser; the registration broadcast below is signed with the keys it produces.
        </p>

        {legacy && !mnemonic && (
          <p role="status" style={{ color: 'var(--ag-ochre-text)' }}>
            This browser holds the old single-secret key from the earlier version of this page. That secret cannot
            derive an account, so it cannot be upgraded: create a new key below and the old secret is deleted with it.
          </p>
        )}

        {!mnemonic && (
          <div style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <button type="button" className="ag-btn ag-btn--primary" data-testid="add-create-key" onClick={() => void createKey()}>
                <span>Create my key</span>
              </button>
              <button type="button" className="ag-btn" data-testid="add-import-toggle" onClick={() => setImportOpen((v) => !v)}>
                <span>{importOpen ? 'Close import' : 'Import a key'}</span>
              </button>
            </div>
            {importOpen && (
              <div>
                <label htmlFor="add-import" style={{ display: 'block', color: 'var(--ag-slate)', marginBottom: 6 }}>
                  Your 12 or 24 words, separated by spaces
                </label>
                <textarea
                  id="add-import"
                  data-testid="add-import-text"
                  className="ag-mono"
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  rows={3}
                  spellCheck={false}
                  autoComplete="off"
                  style={{ width: '100%', background: 'var(--ag-paper)', color: 'var(--ag-ink)', border: '1px solid var(--ag-line)', borderRadius: 12, padding: 12 }}
                />
                <div style={{ display: 'flex', gap: 12, marginTop: 8 }}>
                  <button type="button" className="ag-btn ag-btn--primary" data-testid="add-import-submit" onClick={() => void importKey()}>
                    <span>Import</span>
                  </button>
                </div>
                {importErr && <p role="alert" style={{ color: 'var(--ag-oxide)' }}>{importErr}</p>}
              </div>
            )}
          </div>
        )}

        {mnemonic && (
          <div style={{ display: 'grid', gap: 12 }}>
            <details>
              <summary style={{ cursor: 'pointer', minHeight: 44, display: 'flex', alignItems: 'center' }}>
                Your 12 words (write them down; they restore this account anywhere)
              </summary>
              <div style={{ marginTop: 8 }}>
                <Words words={mnemonic} />
              </div>
            </details>
            {identity ? (
              <dl className="ag-mono" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: 0 }}>
                <dt style={{ color: 'var(--ag-slate)' }}>EVM address</dt>
                <dd style={{ margin: 0, overflowWrap: 'anywhere' }} data-testid="add-evm-address">{identity.evm}</dd>
                <dt style={{ color: 'var(--ag-slate)' }}>qor1 address</dt>
                <dd style={{ margin: 0, overflowWrap: 'anywhere' }} data-testid="add-qor1-address">{identity.qor1}</dd>
                <dt style={{ color: 'var(--ag-slate)' }}>ML-DSA-87 public key</dt>
                <dd style={{ margin: 0 }}>{identity.pqcPublicKey.length.toLocaleString()} bytes</dd>
              </dl>
            ) : (
              <p role="status" style={{ color: 'var(--ag-slate)' }}>{deriveErr ? `Deriving the account failed: ${deriveErr}` : 'Deriving the account…'}</p>
            )}
            <p style={{ color: 'var(--ag-slate)' }}>
              Stored in cleartext in this browser so a pending reveal survives a reload — anyone with access to this
              device can read it. Forget deletes it here; a saved phrase still restores it.
            </p>
            <button type="button" className="ag-btn" data-testid="add-forget-key" onClick={forgetKey}>
              <span>Forget this key</span>
            </button>
          </div>
        )}
      </section>

      {/* ---------------- Step 2 — register ---------------- */}
      <section className="ag-card" aria-label="Step 2 — register">
        <h2 style={{ marginTop: 0 }}>2 · Register (free)</h2>
        <p>
          The chain keeps a registry of post-quantum keys. Registration is one signed transaction: the sponsor sends
          the small fee, then this page signs a proof of possession with the ML-DSA-87 key and broadcasts the
          registration (secp256k1 + ML-DSA-87) to Diana. It costs you nothing.
        </p>
        {identity ? (
          <>
            <p className="ag-mono" data-testid="add-key-status" style={{ color: keyErr ? 'var(--ag-oxide)' : 'var(--ag-slate)' }}>
              {keyErr
                ? `Could not read the key registry: ${keyErr}`
                : keyStatus
                  ? keyStatus.registered && keyStatus.possessionProven
                    ? `Registered · algo ${keyStatus.algoId} · public key ${keyStatus.pkLen} bytes · possession proven`
                    : `Not registered yet (registry: ${keyStatus.registered ? 'key present, possession not proven' : 'no key'})`
                  : 'Reading the key registry…'}
            </p>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="ag-btn ag-btn--primary"
                data-testid="add-register"
                disabled={registering || registered || !!keyErr}
                onClick={() => void doRegister()}
              >
                <span>{registering ? 'Registering…' : registered ? 'Registered' : 'Register my key'}</span>
              </button>
            </div>
            {regSteps.length > 0 && (
              <ol style={{ margin: '12px 0 0', paddingLeft: 18, display: 'grid', gap: 6 }}>
                {regSteps.map((s, i) => (
                  <li key={`${s.step}-${i}`} style={{ color: s.step === 'done' ? 'var(--ag-verdigris-text)' : 'var(--ag-ink)' }}>
                    {s.text}
                    {s.txHash && (
                      <>
                        {' '}
                        <a className="ag-mono ag-addr" href={PROOF_TX(s.txHash)} title={s.txHash}>
                          {shortHash(s.txHash)}
                        </a>
                      </>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </>
        ) : (
          <p style={{ color: 'var(--ag-slate)' }}>Create or import a key first.</p>
        )}

        <div data-testid="add-qorex" style={{ marginTop: 20, paddingTop: 16, borderTop: '1px solid var(--ag-line)' }}>
          <h3 style={{ margin: '0 0 6px' }}>Or sign with your QoreX wallet</h3>
          <p style={{ margin: '0 0 12px' }}>
            QoreX holds the ML-DSA-87 key itself, so this page never sees it. This sends one native-lane
            transaction (1 uqor to your own address, memo <span className="ag-mono">{qxMemo}</span>) and shows the wallet&rsquo;s
            reply, which proves the wallet is connected and says whether QoreX added the ML-DSA-87 signature. It does not join the
            round: Step 3, the contribution, is still signed with the in-browser key above. QoreX has to be on the Diana
            testnet, in Developer mode.</p>
          {!qxNative ? (
            <p data-testid="add-qorex-absent" style={{ color: 'var(--ag-slate)' }}>
              QoreX is not in this browser, so this option is unavailable here. The in-browser key above works without it.
            </p>
          ) : !qorexCanSign(qxNative) ? (
            <p style={{ color: 'var(--ag-slate)' }}>This QoreX build cannot sign and broadcast a transaction, so the option stays off.</p>
          ) : (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
              {!qxAddr ? (
                <button type="button" className="ag-btn" data-testid="add-qorex-connect" disabled={qxBusy !== null} onClick={() => void connectQorex()}>
                  <span>{qxBusy === 'connect' ? 'Connecting…' : 'Connect QoreX'}</span>
                </button>
              ) : (
                <>
                  <span className="ag-mono ag-addr" data-testid="add-qorex-addr" title={qxAddr}>{qxAddr}</span>
                  <button type="button" className="ag-btn ag-btn--primary" data-testid="add-qorex-sign" disabled={qxBusy !== null} onClick={() => setQxReview(true)}>
                    <span>{qxBusy === 'sign' ? 'Signing in QoreX…' : 'Sign a 1 uqor transaction with QoreX'}</span>
                  </button>
                </>
              )}
            </div>
          )}
          {qxErr && (
            <p role="alert" data-testid="add-qorex-error" style={{ color: 'var(--ag-oxide)' }}>Not sent: {qxErr}</p>
          )}
          {qxResult && (
            <dl className="ag-mono" data-testid="add-qorex-result" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: '12px 0 0' }}>
              <dt style={{ color: 'var(--ag-slate)' }}>Transaction</dt>
              <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>
                {qxResult.txHash ? (
                  <a className="ag-addr" href={PROOF_TX(qxResult.txHash)} title={qxResult.txHash}>{qxResult.txHash}</a>
                ) : 'the wallet returned no hash'}
              </dd>
              <dt style={{ color: 'var(--ag-slate)' }}>Result</dt>
              <dd style={{ margin: 0 }}>code {qxResult.code ?? '?'}{qxResult.height ? ` · height ${qxResult.height}` : ''}</dd>
              <dt style={{ color: 'var(--ag-slate)' }}>Signature</dt>
              <dd
                data-testid="add-qorex-shield"
                style={{ margin: 0, color: readShield(qxResult.shield).kind === 'hybrid' ? 'var(--ag-verdigris-text)' : 'var(--ag-oxide)' }}
              >
                {readShield(qxResult.shield).text}
              </dd>
            </dl>
          )}
        </div>
      </section>

      {/* ---------------- Step 3 — contribute ---------------- */}
      <section className="ag-card" aria-label="Step 3 — contribute">
        <h2 style={{ marginTop: 0 }}>
          3 · Contribute {round && <Tag kind="LIVE" title="Read from the live chain through the backend" />}
        </h2>
        <p>
          A contribution is two transactions: a commit (a hash of your secret, signed with ML-DSA-87) inside the
          commit window, then a reveal of the secret once the window closes. Your term is XORed into the round value.
        </p>
        {roundErr && <p role="alert" style={{ color: 'var(--ag-oxide)' }}>Reading the live round failed: {roundErr}</p>}
        {roundLine}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
          <button
            type="button"
            className="ag-btn ag-btn--primary"
            data-testid="add-contribute"
            disabled={!identity || !registered || !commitOpen || busy !== null || !!contribution}
            onClick={() => setReview(true)}
          >
            <span>{busy === 'commit' ? 'Committing…' : contribution ? `Committed to round ${contribution.round}` : commitOpen ? `Contribute to round ${round?.round}` : 'Waiting for an open round'}</span>
          </button>
          {contribution && !contribution.revealTx && (
            <button type="button" className="ag-btn" data-testid="add-reveal" disabled={!revealOpen || busy !== null} onClick={() => void doReveal()}>
              <span>{busy === 'reveal' ? 'Revealing…' : revealOpen ? 'Reveal my secret now' : 'Reveal opens when the commit window closes'}</span>
            </button>
          )}
        </div>
        {!registered && identity && <p style={{ color: 'var(--ag-slate)' }}>Register your key first — a commit is only accepted from a registered key.</p>}
        {round && !commitOpen && round.status === 'Open' && (
          <p style={{ color: 'var(--ag-slate)' }}>Round {round.round} is open but its commit window has closed. This page picks up the next round automatically.</p>
        )}
        {round && round.status !== 'Open' && (
          <p style={{ color: 'var(--ag-slate)' }}>Round {round.round} is {round.status}, so no round is open to join right now. Rounds are opened on demand (the open call is public), and the team can open one by hand at any time. A round stays joinable for about 2.5 minutes (the commit window) and a full round takes about 6 minutes. This page picks up the next round automatically.</p>
        )}
        {contribution && (
          <dl className="ag-mono" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', marginTop: 12 }}>
            <dt style={{ color: 'var(--ag-slate)' }}>Secret commit</dt>
            <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{contribution.secretCommit}</dd>
            {contribution.commitTx && (
              <>
                <dt style={{ color: 'var(--ag-slate)' }}>Commit tx</dt>
                <dd style={{ margin: 0 }}>
                  <a className="ag-addr" href={PROOF_TX(contribution.commitTx)} title={contribution.commitTx}>
                    {shortHash(contribution.commitTx)}
                  </a>
                </dd>
              </>
            )}
            {contribution.revealTx && (
              <>
                <dt style={{ color: 'var(--ag-slate)' }}>Reveal tx</dt>
                <dd style={{ margin: 0 }}>
                  <a className="ag-addr" href={PROOF_TX(contribution.revealTx)} title={contribution.revealTx}>
                    {shortHash(contribution.revealTx)}
                  </a>
                </dd>
              </>
            )}
          </dl>
        )}
        {flowMsg && (
          <p role={flowMsg.kind === 'err' ? 'alert' : 'status'} style={{ color: flowMsg.kind === 'err' ? 'var(--ag-oxide)' : flowMsg.kind === 'ok' ? 'var(--ag-verdigris-text)' : 'var(--ag-slate)', marginTop: 12 }}>
            {flowMsg.text}{' '}
            {flowMsg.tx && (
              <a className="ag-mono ag-addr" href={PROOF_TX(flowMsg.tx)} title={flowMsg.tx}>
                {shortHash(flowMsg.tx)}
              </a>
            )}
          </p>
        )}
        <p style={{ color: 'var(--ag-slate)', fontSize: 14, marginTop: 12 }}>
          Commits go through the backend relayer ({new URL(API_BASE).host}), which submits the EVM transaction and
          cannot forge the ML-DSA-87 signature or learn an unrevealed secret.
        </p>
      </section>

      {/* ---------------- LAB — local, no chain ---------------- */}
      <section className="ag-card" aria-label="LAB — local run">
        <h2 style={{ marginTop: 0 }}>
          LAB · the round math on this device <Tag kind="ILLUSTRATION" title="Local computation, not a chain round" />
        </h2>
        <p>
          A quick look at what a round does, computed here with real cryptography: three secrets, three commit hashes,
          three terms XORed into one accumulator, and the output hash. Round number 1 is a local label — nothing here
          touches the chain, spends anything or claims a round.
        </p>
        <button type="button" className="ag-btn" data-testid="add-run-lab" disabled={!identity || labBusy} onClick={() => void doLab()}>
          <span>{labBusy ? 'Running…' : 'Run a local round'}</span>
        </button>
        {!identity && <p style={{ color: 'var(--ag-slate)' }}>Create a key first — the signature in the run is yours.</p>}
        {lab && (
          <div style={{ marginTop: 16 }}>
            <table className="ag-mono" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}>
              <thead>
                <tr>
                  <th style={{ textAlign: 'left', color: 'var(--ag-slate)', padding: '4px 8px 4px 0' }}>Guest</th>
                  <th style={{ textAlign: 'left', color: 'var(--ag-slate)', padding: '4px 8px 4px 0' }}>Secret commit</th>
                  <th style={{ textAlign: 'left', color: 'var(--ag-slate)', padding: '4px 0' }}>Term</th>
                </tr>
              </thead>
              <tbody>
                {lab.participants.map((p) => (
                  <tr key={p.address}>
                    <td style={{ padding: '4px 8px 4px 0', verticalAlign: 'top' }}>{p.label}</td>
                    <td style={{ padding: '4px 8px 4px 0', overflowWrap: 'anywhere' }}>{shortHash(p.secretCommit)}</td>
                    <td style={{ padding: '4px 0', overflowWrap: 'anywhere' }}>{shortHash(p.term)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <dl className="ag-mono" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', marginTop: 12 }}>
              <dt style={{ color: 'var(--ag-slate)' }}>Accumulator</dt>
              <dd style={{ margin: 0, overflowWrap: 'anywhere' }} data-testid="lab-acc">{lab.acc}</dd>
              <dt style={{ color: 'var(--ag-slate)' }}>Value</dt>
              <dd style={{ margin: 0, overflowWrap: 'anywhere' }} data-testid="lab-value">{lab.value}</dd>
              <dt style={{ color: 'var(--ag-slate)' }}>Recomputed from the revealed secrets</dt>
              <dd style={{ margin: 0, overflowWrap: 'anywhere' }}>{lab.recomputed}</dd>
              <dt style={{ color: 'var(--ag-slate)' }}>Match</dt>
              <dd style={{ margin: 0, color: lab.recomputed === lab.value ? 'var(--ag-verdigris-text)' : 'var(--ag-oxide)' }}>
                {lab.recomputed === lab.value ? 'identical' : 'different'}
              </dd>
              <dt style={{ color: 'var(--ag-slate)' }}>Your ML-DSA-87 signature</dt>
              <dd style={{ margin: 0, color: lab.signatureOk ? 'var(--ag-verdigris-text)' : 'var(--ag-oxide)' }}>
                {lab.signatureOk ? 'verifies against your public key' : 'does not verify'}
              </dd>
            </dl>
          </div>
        )}
      </section>

      {review && round && identity && (
        <SignReviewSheet
          title="Review your contribution"
          rows={[
            { key: 'Round', value: `${round.round} · ${round.status}`, critical: true },
            { key: 'Action', value: 'guest commit (ML-DSA-87 signed)', critical: true },
            { key: 'Deadline block', value: round.commitEnd.toLocaleString(), critical: true },
            { key: 'From', value: identity.evm },
            { key: 'Fee', value: 'Sponsored — 0 QOR from you' },
            { key: 'Secret', value: 'Stored on this device before sending; revealed after the commit window' },
          ]}
          raw={`Views.digestGuest(${round.round}, ${identity.evm}, secretCommit, ${round.commitEnd})\nsecretCommit = keccak256(abi.encode(keccak256("ASTRAGAL_SECRET_V1"), 9800, ${LIVE_CORE}, ${round.round}, ${identity.evm}, secret))\nThe secret itself is never shown and never sent before the reveal.`}
          onConfirm={() => void doCommit()}
          onCancel={() => setReview(false)}
        />
      )}
      {qxReview && qxAddr && (
        <SignReviewSheet
          title="Review your QoreX transaction"
          rows={[
            { key: 'Action', value: 'send 1 uqor with QoreX (does not join the round)', critical: true },
            { key: 'Chain', value: 'qorechain-diana (testnet)', critical: true },
            { key: 'Send', value: '1 uqor to your own address', critical: true },
            { key: 'From', value: qxAddr },
            { key: 'Memo', value: qxMemo },
            { key: 'Lane', value: 'native lane, QoreX adds ML-DSA-87; you confirm again in the wallet' },
          ]}
          raw={`MsgSend{ from: ${qxAddr}, to: ${qxAddr}, amount: [1 uqor] }\nmemo: ${qxMemo}\nwindow.qorex.native.signAndBroadcast on ${'qorechain-diana'}`}
          onConfirm={() => void signSeatWithQorex()}
          onCancel={() => setQxReview(false)}
        />
      )}
    </div>
  );
}
