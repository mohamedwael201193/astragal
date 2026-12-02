import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { SignReviewSheet } from './SignReviewHost';
import { Stepper, type StepState, type StepView } from './Stepper';
import { RoundClock } from './RoundClock';
import {
  qorexCanSign,
  qorexCanSignMessage,
  qorexConnect,
  rememberedQorexAddr,
  rememberQorexAddr,
  useQorexNative,
  qorexSignCheck,
  qorexSignDigest,
  qor1ToEvm,
  readHybridTx,
  readShield,
  type HybridReadBack,
  type QoreXResult,
} from '../lib/qorex';
import {
  commitGuestSigned,
  loadContribution,
  openNextRound,
  pqcKeyStatus,
  revealGuest,
  type Contribution,
  type KeyStatus,
} from '../lib/guest';
import { headOf, useHeadBlock, useLatestRound } from '../lib/head';
import { LIVE_CORE, PROOF_TX, shortHash } from '../lib/labels';

/**
 * QorexPath — the Quantum Pass flow, end to end, with the QoreX wallet.
 *
 *  1. Connect QoreX (one approval per site; the page learns the public address only).
 *  2. One hybrid-signed native transaction through QoreX (secp256k1 + ML-DSA-87),
 *     then READ IT BACK from the chain: the page fetches the stored transaction and
 *     shows what the validators recorded (`pqc_hybrid_verify`), not what the wallet said.
 *     QoreX registers the wallet's ML-DSA-87 key with its first send.
 *  3. Join the live round with the wallet's own post-quantum key: QoreX signs the
 *     commit digest (QoreSign), the relayer submits it, and the Astragal core checks
 *     it with pqcVerify (0x0A01) against the key the chain holds for this address.
 *  4. Reveal, automatically, when the commit window closes.
 *
 * Every state shown comes from a wallet reply or a chain read.
 */

const EXPLORER_TX = (h: string) => `https://explore.qore.network/tx/${h.replace(/^0x/, '').toUpperCase()}`;
const MEMO = 'astragal:qorex-check';

function msg(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/reject|denied|cancel/i.test(m)) return 'You declined it in QoreX. Nothing was sent.';
  return m;
}

export function QorexPath() {
  const native = useQorexNative();
  const [addr, setAddr] = useState<string | null>(null);
  const evm = addr ? safeEvm(addr) : null;
  const [connectState, setConnectState] = useState<StepState>('wait');
  const [connectErr, setConnectErr] = useState<string | null>(null);

  const [txState, setTxState] = useState<StepState>('idle');
  const [txErr, setTxErr] = useState<string | null>(null);
  const [txReply, setTxReply] = useState<QoreXResult | null>(null);
  const [readBack, setReadBack] = useState<HybridReadBack | null>(null);
  const [txReview, setTxReview] = useState(false);

  const [keyStatus, setKeyStatus] = useState<KeyStatus | null>(null);

  const { round, error: roundErr, refresh: refreshRound } = useLatestRound();
  const head = headOf(round, useHeadBlock());
  const [contribution, setContribution] = useState<Contribution | null>(null);
  const [joinState, setJoinState] = useState<StepState>('idle');
  const [joinPhase, setJoinPhase] = useState<string | null>(null);
  const [joinErr, setJoinErr] = useState<string | null>(null);
  const [joinReview, setJoinReview] = useState(false);
  const [revealErr, setRevealErr] = useState<string | null>(null);
  const [revealBusy, setRevealBusy] = useState(false);
  const revealGuard = useRef<number | null>(null);
  const [openMsg, setOpenMsg] = useState<string | null>(null);
  const [openBusy, setOpenBusy] = useState(false);

  /* key registry for the wallet's address (precompile 0x0A02) */
  const refreshKey = useCallback(async () => {
    if (!evm) return;
    try {
      setKeyStatus(await pqcKeyStatus(evm));
    } catch {
      setKeyStatus(null);
    }
  }, [evm]);
  useEffect(() => {
    void refreshKey();
  }, [refreshKey]);

  /* saved contribution of this wallet in the round on screen */
  useEffect(() => {
    if (!evm || !round) return;
    let alive = true;
    loadContribution(round.round, evm).then((c) => alive && c && setContribution(c)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [evm, round]);

  const connect = async () => {
    if (!native) return;
    setConnectState('work');
    setConnectErr(null);
    try {
      const a = await qorexConnect(native);
      setAddr(a);
      rememberQorexAddr(a);
      setConnectState('done');
      setTxState('wait');
    } catch (e) {
      setConnectErr(msg(e));
      setConnectState('fail');
    }
  };

  /* Reconnect on reload when this site was connected before. QoreX answers
     without a popup for an already-approved site; if it asks, the user sees it. */
  const autoTried = useRef(false);
  useEffect(() => {
    if (!native || addr || autoTried.current || !rememberedQorexAddr()) return;
    autoTried.current = true;
    void connect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [native, addr]);

  const sendHybrid = async () => {
    if (!native || !addr) return;
    setTxReview(false);
    setTxState('work');
    setTxErr(null);
    setReadBack(null);
    try {
      const r = await qorexSignCheck(native, addr, MEMO);
      setTxReply(r);
      if (!r.txHash) throw new Error('QoreX returned no transaction hash.');
      if (r.code !== undefined && r.code !== 0) throw new Error(`the chain refused it with code ${r.code}`);
      setReadBack(await readHybridTx(r.txHash));
      setTxState('done');
      void refreshKey();
    } catch (e) {
      setTxErr(msg(e));
      setTxState('fail');
    }
  };

  const registered = !!keyStatus?.registered && !!keyStatus?.possessionProven && keyStatus.algoId === 1;
  const now = head ?? 0;
  const commitOpen = !!round && round.status === 'Open' && now < round.commitEnd;
  const revealOpen = !!round && !!contribution && round.round === contribution.round && now >= round.commitEnd && now < round.ackEnd;

  const join = async () => {
    if (!native || !addr || !evm || !round) return;
    setJoinReview(false);
    setJoinState('work');
    setJoinErr(null);
    try {
      const res = await commitGuestSigned(evm, round.round, (d) => qorexSignDigest(native, addr, d), (s) =>
        setJoinPhase(s === 'digest' ? 'Reading the commit digest from the views contract…' : s === 'sign' ? 'Approve the message in QoreX…' : 'Signed. The relayer is submitting it; the core is checking your ML-DSA-87 signature with pqcVerify…'),
      );
      setContribution(res.contribution);
      setJoinState('done');
      setJoinPhase(null);
    } catch (e) {
      setJoinErr(msg(e));
      setJoinState('fail');
      setJoinPhase(null);
    }
  };

  const reveal = useCallback(async () => {
    if (!evm || !contribution) return;
    setRevealBusy(true);
    setRevealErr(null);
    try {
      await revealGuest({ evm }, contribution.round);
      setContribution(await loadContribution(contribution.round, evm));
    } catch (e) {
      revealGuard.current = null;
      setRevealErr(msg(e));
    } finally {
      setRevealBusy(false);
    }
  }, [evm, contribution]);

  /* reveal automatically once the window opens */
  useEffect(() => {
    if (!contribution || contribution.revealTx || !revealOpen || revealBusy) return;
    if (revealGuard.current === contribution.round) return;
    revealGuard.current = contribution.round;
    void reveal();
  }, [contribution, revealOpen, revealBusy, reveal]);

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

  if (!native) {
    return (
      <section className="ag-card" aria-label="QoreX path" data-testid="qx-absent" style={{ marginTop: 16 }}>
        <h2 style={{ marginTop: 0 }}>QoreX is not in this browser</h2>
        <p>
          Install the official QoreX extension from the Chrome Web Store, unlock it, then tap the version number seven times
          and choose <strong>Switch to testnet (diana)</strong>. Reload this page and this path lights up. On a phone, open this
          page inside the QoreX app&rsquo;s browser.
        </p>
        <p style={{ color: 'var(--ag-slate)' }}>No wallet? The other path makes a key in this browser and works without one.</p>
      </section>
    );
  }

  const joinStepState: StepState = contribution ? 'done' : joinState === 'idle' ? (registered && addr ? 'wait' : 'idle') : joinState;
  const revealStepState: StepState = contribution?.revealTx ? 'done' : revealErr ? 'fail' : revealBusy ? 'work' : contribution ? 'wait' : 'idle';

  const steps: StepView[] = [
    {
      key: 'connect',
      title: 'Connect QoreX',
      state: connectState,
      detail: addr ? (
        <dl className="ag-kv ag-mono" data-testid="qx-account">
          <dt>qor1</dt>
          <dd data-testid="add-qorex-addr">{addr}</dd>
          <dt>0x</dt>
          <dd>{evm}</dd>
          <dt>ML-DSA-87 key</dt>
          <dd className={registered ? 'ag-ok' : undefined}>
            {keyStatus === null ? 'reading the registry…' : registered ? `registered on chain · public key ${keyStatus.pkLen.toLocaleString('en-US')} bytes (an ML-DSA-87 public key is 2,592; a signature is 4,627) · possession proven` : 'not registered yet: QoreX registers it with your first send (step 2)'}
          </dd>
        </dl>
      ) : (
        <>
          <p style={{ margin: 0 }}>QoreX shows the site and asks once. The page learns your public address and nothing else.</p>
          <button type="button" className="ag-btn ag-btn--primary" data-testid="add-qorex-connect" disabled={connectState === 'work'} onClick={() => void connect()}>
            <span>{connectState === 'work' ? 'Waiting for QoreX…' : 'Connect QoreX'}</span>
          </button>
          {connectErr && <p role="alert" className="ag-err">{connectErr}</p>}
        </>
      ),
    },
    {
      key: 'hybrid',
      title: 'Send one hybrid-signed transaction, then read it back from the chain',
      state: addr ? txState : 'idle',
      detail: !addr ? undefined : (
        <>
          {!readBack && (
            <p style={{ margin: 0 }}>
              QoreX signs 1 uqor to your own address with secp256k1 and ML-DSA-87 together (memo <span className="ag-mono">{MEMO}</span>). Then this page
              fetches the stored transaction from Diana and shows what the validators recorded.
            </p>
          )}
          {txState !== 'done' && (
            <button type="button" className="ag-btn ag-btn--primary" data-testid="add-qorex-sign" disabled={txState === 'work' || !qorexCanSign(native)} onClick={() => setTxReview(true)}>
              <span>{txState === 'work' ? (txReply ? 'Reading it back from the chain…' : 'Approve it in QoreX…') : 'Sign with QoreX'}</span>
            </button>
          )}
          {txErr && <p role="alert" className="ag-err" data-testid="add-qorex-error">Not sent: {txErr}</p>}
          {readBack && (
            <dl className="ag-kv ag-mono" data-testid="add-qorex-result">
              <dt>Transaction</dt>
              <dd>
                <a className="ag-addr" href={EXPLORER_TX(readBack.hash)} target="_blank" rel="noreferrer" title="Open on the Diana explorer">{readBack.hash}</a>
              </dd>
              <dt>Chain result</dt>
              <dd>code {readBack.code} · block {readBack.height.toLocaleString()}</dd>
              <dt>Validators recorded</dt>
              <dd data-testid="add-qorex-shield" className={readBack.hybridStatus === 'verified' ? 'ag-ok' : 'ag-err'}>
                {readBack.hybridStatus === 'verified'
                  ? `pqc_hybrid_verify: verified · ${readBack.algorithm === 'dilithium5' ? 'ML-DSA-87 (dilithium5)' : readBack.algorithm ?? ''} + secp256k1`
                  : `pqc_hybrid_verify: ${readBack.hybridStatus ?? 'absent'}, so this is not claimed as hybrid`}
              </dd>
              <dt>PQC extension in the tx</dt>
              <dd>{readBack.hasPqcExtension ? 'PQCHybridSignature present' : 'absent'}</dd>
              <dt>Wallet said</dt>
              <dd>{readShield(txReply?.shield).text}</dd>
            </dl>
          )}
        </>
      ),
    },
    {
      key: 'join',
      title: 'Join the live round with your QoreX key',
      state: addr ? joinStepState : 'idle',
      detail: !addr ? undefined : (
        <>
          {!contribution && (
            <p style={{ margin: 0 }}>
              QoreX signs this round&rsquo;s commit digest with your wallet&rsquo;s ML-DSA-87 key. The Astragal core verifies it on chain with
              pqcVerify (0x0A01) against the key the registry holds for {evm ? shortHash(evm) : 'your address'}. The relayer pays the gas and cannot forge it.
            </p>
          )}
          {roundErr && <p role="alert" className="ag-err">Reading the live round failed: {roundErr}</p>}
          {!contribution && <RoundClock round={round} head={head} />}
          {round && !contribution && (
            <p className="ag-mono" style={{ margin: '8px 0 0' }} data-testid="qx-round">
              Round {round.round} · {round.status}
              {commitOpen ? ` · commit closes at block ${round.commitEnd.toLocaleString()} (${(round.commitEnd - now).toLocaleString()} blocks left)` : ''}
            </p>
          )}
          {!contribution && (
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
              <button
                type="button"
                className="ag-btn ag-btn--primary"
                data-testid="qx-join"
                disabled={!registered || !commitOpen || joinState === 'work' || !qorexCanSignMessage(native)}
                onClick={() => setJoinReview(true)}
              >
                <span>{joinState === 'work' ? 'Joining…' : commitOpen ? `Join round ${round?.round} with QoreX` : 'Waiting for an open round'}</span>
              </button>
              {round && !commitOpen && (
                <button type="button" className="ag-btn" data-testid="qx-open-round" disabled={openBusy || !registered} title={registered ? undefined : 'Register your key (step 2) first, so you can join the round you open'} onClick={() => void openRound()}>
                  <span>{openBusy ? 'Opening…' : 'Open the next round'}</span>
                </button>
              )}
            </div>
          )}
          {!registered && addr && !contribution && <p style={{ color: 'var(--ag-slate)', margin: '8px 0 0' }}>Step 2 registers your key; the core refuses a commit from an unregistered key.</p>}
          {openMsg && <p role="status" style={{ margin: '8px 0 0' }} data-testid="qx-open-msg">{openMsg}</p>}
          {joinPhase && <p role="status" style={{ margin: '8px 0 0' }}>{joinPhase}</p>}
          {joinErr && <p role="alert" className="ag-err">Not joined: {joinErr}</p>}
          {contribution && (
            <dl className="ag-kv ag-mono" data-testid="qx-commit">
              <dt>Round</dt>
              <dd>{contribution.round}</dd>
              <dt>Signed by</dt>
              <dd>QoreX · ML-DSA-87 · {((contribution.signature.length - 2) / 2).toLocaleString()} bytes</dd>
              <dt>Commit tx</dt>
              <dd>{contribution.commitTx ? <a className="ag-addr" href={PROOF_TX(contribution.commitTx)} title={contribution.commitTx}>{contribution.commitTx}</a> : 'pending'}</dd>
            </dl>
          )}
        </>
      ),
    },
    {
      key: 'reveal',
      title: 'Reveal your secret',
      state: revealStepState,
      detail: !contribution ? undefined : (
        <>
          {!contribution.revealTx && (
            <p style={{ margin: 0 }}>
              {revealOpen ? 'The reveal window is open; sending it now.' : `Sent automatically when the commit window closes at block ${contribution.deadline.toLocaleString()}. Keep this tab open.`}
            </p>
          )}
          {!contribution.revealTx && revealErr && (
            <>
              <p role="alert" className="ag-err">{revealErr}</p>
              <button type="button" className="ag-btn" disabled={!revealOpen || revealBusy} onClick={() => void reveal()}>
                <span>Retry the reveal</span>
              </button>
            </>
          )}
          {contribution.revealTx && (
            <dl className="ag-kv ag-mono" data-testid="qx-reveal">
              <dt>Reveal tx</dt>
              <dd><a className="ag-addr" href={PROOF_TX(contribution.revealTx)} title={contribution.revealTx}>{contribution.revealTx}</a></dd>
              <dt>Next</dt>
              <dd>Your term is XORed into round {contribution.round}. Once it finalizes, <Link className="ag-tap" to={`/verify?round=${contribution.round}`}>recompute it on Verify</Link> or <Link className="ag-tap" data-testid="qx-account-link" to={`/account?a=${addr ?? ''}`}>see every round your key joined</Link>.</dd>
            </dl>
          )}
        </>
      ),
    },
  ];

  return (
    <section className="ag-card" aria-label="QoreX path" data-testid="add-qorex" style={{ marginTop: 16 }}>
      <h2 style={{ marginTop: 0 }}>With your QoreX wallet</h2>
      <p style={{ margin: 0, color: 'var(--ag-slate)' }}>QoreX holds the post-quantum key. This page never sees it; it only asks, and reads the chain.</p>
      <Stepper steps={steps} label="QoreX flow" />

      {txReview && addr && (
        <SignReviewSheet
          title="Review the QoreX transaction"
          rows={[
            { key: 'Action', value: 'send 1 uqor to your own address', critical: true },
            { key: 'Chain', value: 'qorechain-diana (testnet)', critical: true },
            { key: 'Signature', value: 'secp256k1 + ML-DSA-87 (hybrid), added by QoreX', critical: true },
            { key: 'From / to', value: addr },
            { key: 'Memo', value: MEMO },
            { key: 'Fee', value: 'paid from your wallet; QoreX shows it before you approve' },
          ]}
          raw={`window.qorex.native.signAndBroadcast({ chainId: "qorechain-diana", messages: [MsgSend{ from: ${addr}, to: ${addr}, amount: 1uqor }], memo: "${MEMO}" })\nthen GET api-testnet.qore.host/cosmos/tx/v1beta1/txs/<hash> → events.pqc_hybrid_verify`}
          onConfirm={() => void sendHybrid()}
          onCancel={() => setTxReview(false)}
        />
      )}
      {joinReview && addr && evm && round && (
        <SignReviewSheet
          title="Review your contribution"
          rows={[
            { key: 'Round', value: `${round.round} · ${round.status}`, critical: true },
            { key: 'Action', value: 'guest commit, signed by QoreX with ML-DSA-87', critical: true },
            { key: 'Deadline block', value: `${round.commitEnd.toLocaleString()} · ${Math.max(0, round.commitEnd - now).toLocaleString()} blocks (about ${Math.max(0, Math.round((round.commitEnd - now) * 1.5))} s) left`, critical: true },
            { key: 'Guest', value: `${addr} (${evm})` },
            { key: 'Fee', value: 'Sponsored: 0 QOR from you' },
            { key: 'Signed message', value: 'qorechain-msg-v1|qorechain-diana|0x<digest> (99 bytes). The digest is of the commitment hash, not the secret.', critical: true },
            { key: 'Secret', value: 'stays on this device; not in the signed message; not sent to the relayer or the chain until reveal' },
          ]}
          raw={`QoreX signArbitrary data = "0x" + digest (32 bytes).\nThe 99-byte message the core verifies is "qorechain-msg-v1|qorechain-diana|" + that data.\ndigest = Views.digestGuest(${round.round}, ${evm}, secretCommit, ${round.commitEnd})\nsecretCommit = keccak(DOM_SECRET, chainid, core, round, guest, secret). The secret is not in this message, not in this sheet, and not in the /api/commit/guest body.\ncore ${LIVE_CORE}: pqcKeyStatus(${evm}) then pqcVerify(pubkey, sig, message)`}
          onConfirm={() => void join()}
          onCancel={() => setJoinReview(false)}
          blocked={commitOpen ? undefined : `Round ${round.round}'s commit window closed at block ${round.commitEnd.toLocaleString()}. Nothing was signed; join the next round.`}
        />
      )}
    </section>
  );
}

function safeEvm(a: string): `0x${string}` | null {
  try {
    return qor1ToEvm(a);
  } catch {
    return null;
  }
}
