import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SignReviewSheet } from './SignReviewHost';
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
  openNextRound,
  normaliseMnemonic,
  pqcKeyStatus,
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
} from '../lib/guest';
import { headOf, useCadence, useHeadBlock, useLatestRound } from '../lib/head';
import { RoundClock } from './RoundClock';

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

  const { round, error: roundErr, refresh: refreshRound } = useLatestRound();
  const cadence = useCadence();
  const head = headOf(round, useHeadBlock());
  const [contribution, setContribution] = useState<Contribution | null>(null);
  const [busy, setBusy] = useState<'commit' | 'reveal' | null>(null);
  const [flowMsg, setFlowMsg] = useState<{ kind: 'ok' | 'err' | 'info'; text: string; tx?: string } | null>(null);
  const [review, setReview] = useState(false);

  const [openMsg, setOpenMsg] = useState<string | null>(null);
  const [openBusy, setOpenBusy] = useState(false);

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
      refreshRound();
      if (n >= 10) clearInterval(id);
    }, 4000);
  }, [refreshRound]);

  useEffect(() => {
    if (!identity || !round || !contribution || contribution.revealTx || busy) return;
    if (round.round !== contribution.round) return;
    const hb = head ?? round.asOfBlock;
    if (hb < round.commitEnd || hb >= round.ackEnd) return;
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
  }, [identity, round, head, contribution, busy, catchUpRound]);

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

  const openRound = async () => {
    setOpenBusy(true);
    setOpenMsg(null);
    try {
      const r = await openNextRound();
      setOpenMsg(`A new round was opened${r.txHash ? ` (tx ${shortHash(r.txHash)})` : ''}. It appears here within a few seconds.`);
      setTimeout(refreshRound, 3000);
    } catch (e) {
      setOpenMsg(msg(e).replace(/^[A-Za-z]+: /, ''));
    } finally {
      setOpenBusy(false);
    }
  };

  const now = head ?? 0;
  const commitOpen = !!round && round.status === 'Open' && now < round.commitEnd;
  const revealOpen = !!round && now >= round.commitEnd && now < round.ackEnd;
  const registered = !!keyStatus?.registered && !!keyStatus?.possessionProven;

  const roundLine = useMemo(() => {
    if (!round) return null;
    const left = round.commitEnd - now;
    return (
      <dl className="ag-mono" style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: '12px 0 0' }}>
        <dt style={{ color: 'var(--ag-slate)' }}>Round</dt>
        <dd style={{ margin: 0 }}>{round.round} · {round.status}</dd>
        <dt style={{ color: 'var(--ag-slate)' }}>Now / commit closes</dt>
        <dd style={{ margin: 0 }}>
          block {now.toLocaleString()} / {round.commitEnd.toLocaleString()}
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
  }, [round, now]);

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
                    ? `Registered · algo ${keyStatus.algoId} · public key ${keyStatus.pkLen.toLocaleString('en-US')} bytes (ML-DSA-87 public key is 2,592; a signature is 4,627) · possession proven`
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
        <RoundClock round={round} head={head} />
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
          {round && !commitOpen && !contribution && (
            <button type="button" className="ag-btn" data-testid="add-open-round" disabled={openBusy || !identity || !registered} title={!identity || !registered ? 'Make and register a key on this path first, so you can join the round you open' : undefined} onClick={() => void openRound()}>
              <span>{openBusy ? 'Opening…' : 'Open the next round'}</span>
            </button>
          )}
          {contribution && !contribution.revealTx && (
            <button type="button" className="ag-btn" data-testid="add-reveal" disabled={!revealOpen || busy !== null} onClick={() => void doReveal()}>
              <span>{busy === 'reveal' ? 'Revealing…' : revealOpen ? 'Reveal my secret now' : 'Reveal opens when the commit window closes'}</span>
            </button>
          )}
        </div>
        {round && !commitOpen && !contribution && (!identity || !registered) && (
          <p style={{ color: 'var(--ag-slate)' }} data-testid="add-open-gate">Opening a round is enabled once this path has a registered key, so the round you open is one you can join. Using QoreX? Switch to the QoreX path above.</p>
        )}
        {openMsg && <p role="status" data-testid="add-open-msg">{openMsg}</p>}
        {!registered && identity && <p style={{ color: 'var(--ag-slate)' }}>Register your key first — a commit is only accepted from a registered key.</p>}
        {round && !commitOpen && round.status === 'Open' && (
          <p style={{ color: 'var(--ag-slate)' }}>Round {round.round} is open but its commit window has closed. This page picks up the next round automatically.</p>
        )}
        {round && round.status !== 'Open' && (
          <p style={{ color: 'var(--ag-slate)' }}>Round {round.round} is {round.status}, so no round is open to join right now. {cadence?.autoDrive ? `The service opens one by itself after about ${cadence.driveIdleMin} idle minutes, and anyone can open one sooner with the button above (at most one per ${cadence.openCooldownMin} minutes, only while the keepers run).` : `Anyone can open the next one with the button above (at most one per ${cadence?.openCooldownMin ?? 30} minutes, only while the keepers run).`} A round stays joinable for about 2.5 minutes and a full round takes about 6 minutes. This page picks it up automatically.</p>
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
            <table className="ag-mono" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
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
            { key: 'Deadline block', value: `${round.commitEnd.toLocaleString()} · ${Math.max(0, round.commitEnd - now).toLocaleString()} blocks (about ${Math.max(0, Math.round((round.commitEnd - now) * 1.5))} s) left`, critical: true },
            { key: 'From', value: identity.evm },
            { key: 'Fee', value: 'Sponsored — 0 QOR from you' },
            { key: 'Secret', value: 'Stored on this device before sending; revealed after the commit window' },
          ]}
          raw={`Views.digestGuest(${round.round}, ${identity.evm}, secretCommit, ${round.commitEnd})\nsecretCommit = keccak256(abi.encode(keccak256("ASTRAGAL_SECRET_V1"), 9800, ${LIVE_CORE}, ${round.round}, ${identity.evm}, secret))\nThe secret itself is never shown and never sent before the reveal.`}
          onConfirm={() => void doCommit()}
          onCancel={() => setReview(false)}
          blocked={commitOpen ? undefined : `Round ${round.round}'s commit window closed at block ${round.commitEnd.toLocaleString()}. Nothing was signed; join the next round.`}
        />
      )}
    </div>
  );
}
