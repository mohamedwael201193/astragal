import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { decodeFunctionData, type Abi } from 'viem';
import astragalAbi from '../abi/Astragal.json';
import registryAbi from '../abi/KeeperRegistry.json';
import routerAbi from '../abi/AstragalRouter.json';
import raffleAbi from '../abi/AstragalRaffle.json';
import sponsorAbi from '../abi/AstragalSponsor.json';
import { API_URL, deployments, shortHash, Tag } from '../lib/labels';

/**
 * /tx/:hash — one proof page for every hash the app shows.
 *
 * An EVM hash (0x…) is read live through the backend proof endpoint: the Diana
 * receipt, the Cosmos hash derived from the chain and the explorer link. A native
 * hash (64 hex) is read straight from Diana's REST API, including what the
 * validators recorded about its post-quantum signature. Nothing is cached here;
 * if the chain cannot be read, the page says so.
 */

const REST = 'https://api-testnet.qore.host';
const EXPLORER = (h: string) => `https://explore.qore.network/tx/${h.replace(/^0x/, '').toUpperCase()}`;

const NAMES: Record<string, { name: string; abi?: Abi }> = {};
function addNames(c: Record<string, { address?: string }>, prefix: string) {
  const abiFor: Record<string, Abi> = {
    astragal: astragalAbi.abi as Abi,
    registry: registryAbi.abi as Abi,
    router: routerAbi.abi as Abi,
    raffle: raffleAbi.abi as Abi,
    sponsor: sponsorAbi.abi as Abi,
    sponsorInUse: sponsorAbi.abi as Abi,
  };
  for (const [k, v] of Object.entries(c)) {
    if (v?.address) NAMES[v.address.toLowerCase()] = { name: `${prefix} ${k === 'astragal' ? 'core' : k === 'sponsorInUse' ? 'sponsor' : k}`, abi: abiFor[k] };
  }
}
addNames(deployments.contracts as unknown as Record<string, { address?: string }>, 'LIVE');
addNames((deployments as unknown as { lab: { contracts: Record<string, { address?: string }> } }).lab.contracts, 'LAB');

type EvmProof = {
  evmHash: string;
  cosmosHash?: string;
  block: number;
  status: string;
  from: string;
  to: string | null;
  gasUsedDecimal?: string;
  contractAddress?: string | null;
  explorerTxUrl?: string;
  tx?: { input?: string; value?: string };
};
type NativeTx = {
  hash: string;
  code: number;
  height: number;
  time: string;
  memo: string;
  types: string[];
  signer: string | null;
  hybrid: string | null;
  algorithm: string | null;
  rawLog?: string;
};

function fnName(to: string | null, input?: string): string | null {
  if (!to || !input || input.length < 10) return null;
  const abi = NAMES[to.toLowerCase()]?.abi;
  if (!abi) return null;
  try {
    return decodeFunctionData({ abi, data: input as `0x${string}` }).functionName;
  } catch {
    return null;
  }
}

async function readEvm(hash: string): Promise<EvmProof> {
  const r = await fetch(`${API_URL}/api/proof/tx/${hash}`);
  const j = (await r.json().catch(() => ({}))) as EvmProof & { ok?: boolean; error?: { message?: string } };
  if (!r.ok || j.ok === false) throw new Error(j.error?.message ?? `HTTP ${r.status}`);
  return j;
}

async function readNative(hash: string): Promise<NativeTx> {
  const r = await fetch(`${REST}/cosmos/tx/v1beta1/txs/${hash.toUpperCase()}`);
  if (!r.ok) throw new Error(r.status === 404 || r.status === 400 ? 'not found on Diana' : `HTTP ${r.status}`);
  const j = (await r.json()) as {
    tx?: { body?: { memo?: string; messages?: { '@type': string; from_address?: string; sender?: string; creator?: string }[] } };
    tx_response: { txhash: string; code: number; height: string; timestamp: string; raw_log?: string; events?: { type: string; attributes: { key: string; value: string }[] }[] };
  };
  const t = j.tx_response;
  const ev = (t.events ?? []).find((e) => e.type === 'pqc_hybrid_verify');
  const a = (k: string) => ev?.attributes.find((x) => x.key === k)?.value ?? null;
  const msgs = j.tx?.body?.messages ?? [];
  return {
    hash: t.txhash,
    code: t.code,
    height: Number(t.height),
    time: t.timestamp,
    memo: j.tx?.body?.memo ?? '',
    types: msgs.map((m) => m['@type'].split('.').pop() ?? m['@type']),
    signer: a('address') ?? msgs[0]?.from_address ?? msgs[0]?.sender ?? msgs[0]?.creator ?? null,
    hybrid: a('status'),
    algorithm: a('algorithm_id'),
    rawLog: t.code !== 0 ? t.raw_log : undefined,
  };
}

export default function Tx() {
  const { hash = '' } = useParams();
  const clean = hash.trim();
  const isEvm = /^0x[0-9a-fA-F]{64}$/.test(clean);
  const isNative = /^[0-9a-fA-F]{64}$/.test(clean);
  const [evm, setEvm] = useState<EvmProof | null>(null);
  const [nat, setNat] = useState<NativeTx | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setEvm(null);
    setNat(null);
    setErr(null);
    (async () => {
      try {
        if (isEvm) {
          const p = await readEvm(clean.toLowerCase());
          if (alive) setEvm(p);
        } else if (isNative) {
          // A bare 64-hex hash can be either kind: try the native lane first, then the EVM receipt.
          try {
            const n = await readNative(clean);
            if (alive) setNat(n);
          } catch {
            const p = await readEvm(`0x${clean.toLowerCase()}`);
            if (alive) setEvm(p);
          }
        } else if (alive) setErr('That is not a transaction hash (64 hex characters, with or without 0x).');
      } catch (e) {
        if (alive) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      alive = false;
    };
  }, [clean, isEvm, isNative]);

  const fn = evm ? fnName(evm.to, evm.tx?.input) : null;
  const toName = evm?.to ? NAMES[evm.to.toLowerCase()]?.name : undefined;

  return (
    <main className="ag-wrap" style={{ paddingBlock: 48, maxWidth: 920 }}>
      <p className="ag-mono" style={{ color: 'var(--ag-slate)', margin: 0 }}>Proof · Diana testnet</p>
      <h1 className="ag-h2" style={{ margin: '8px 0 0' }}>Transaction</h1>
      <p className="ag-mono" style={{ marginTop: 12 }} data-testid="tx-hash">{clean}</p>

      {!evm && !nat && !err && (
        <p role="status" style={{ color: 'var(--ag-slate)' }}>Reading it from the chain…</p>
      )}
      {err && (
        <div className="ag-card" role="alert" style={{ marginTop: 16 }}>
          <h2 style={{ marginTop: 0 }}>Could not read this transaction</h2>
          <p className="ag-err">{err}</p>
          <p style={{ color: 'var(--ag-slate)' }}>Fresh transactions take a few seconds to index. Reload in a moment.</p>
        </div>
      )}

      {evm && (
        <section className="ag-card" style={{ marginTop: 16 }} data-testid="tx-evm">
          <h2 style={{ marginTop: 0 }}>
            EVM transaction <Tag kind="LIVE" title="Read from the Diana receipt just now" />
          </h2>
          <dl className="ag-kv">
            <dt>Result</dt>
            <dd className={evm.status === '0x1' ? 'ag-ok' : 'ag-err'}>{evm.status === '0x1' ? 'success (status 1)' : 'reverted (status 0)'}</dd>
            <dt>Block</dt>
            <dd className="ag-mono">{evm.block.toLocaleString()}</dd>
            {fn && (
              <>
                <dt>Call</dt>
                <dd className="ag-mono">{fn}()</dd>
              </>
            )}
            <dt>To</dt>
            <dd className="ag-mono">{evm.to ? `${toName ? `${toName} · ` : ''}${evm.to}` : `contract creation → ${evm.contractAddress ?? ''}`}</dd>
            <dt>From</dt>
            <dd className="ag-mono">{evm.from}</dd>
            {evm.gasUsedDecimal && (
              <>
                <dt>Gas used</dt>
                <dd className="ag-mono">{Number(evm.gasUsedDecimal).toLocaleString()}</dd>
              </>
            )}
            {evm.cosmosHash && (
              <>
                <dt>Same tx on the native lane</dt>
                <dd className="ag-mono">{evm.cosmosHash}</dd>
              </>
            )}
          </dl>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
            {evm.cosmosHash && (
              <a className="ag-btn ag-btn--primary" href={EXPLORER(evm.cosmosHash)} target="_blank" rel="noreferrer">
                <span>Open on the QoreChain explorer</span>
              </a>
            )}
            <a className="ag-btn" href={`${API_URL}/api/proof/tx/${evm.evmHash}`} target="_blank" rel="noreferrer">
              <span>Raw receipt (JSON)</span>
            </a>
          </div>
          <p style={{ color: 'var(--ag-slate)', marginBottom: 0 }}>
            The explorer opens on Mainnet and indexes native-lane hashes only: switch its header to <strong>Testnet</strong> and the hash above resolves.
          </p>
        </section>
      )}

      {nat && (
        <section className="ag-card" style={{ marginTop: 16 }} data-testid="tx-native">
          <h2 style={{ marginTop: 0 }}>
            Native transaction <Tag kind="LIVE" title="Read from Diana REST just now" />
          </h2>
          <dl className="ag-kv">
            <dt>Result</dt>
            <dd className={nat.code === 0 ? 'ag-ok' : 'ag-err'}>{nat.code === 0 ? 'success (code 0)' : `refused (code ${nat.code})`}</dd>
            <dt>Block</dt>
            <dd className="ag-mono">{nat.height.toLocaleString()} · {new Date(nat.time).toUTCString()}</dd>
            <dt>Messages</dt>
            <dd className="ag-mono">{nat.types.join(', ')}</dd>
            {nat.signer && (
              <>
                <dt>Signer</dt>
                <dd className="ag-mono">{nat.signer}</dd>
              </>
            )}
            <dt>Post-quantum signature</dt>
            <dd className={nat.hybrid === 'verified' ? 'ag-ok' : undefined} data-testid="tx-hybrid">
              {nat.hybrid === 'verified'
                ? `verified by the validators · ${nat.algorithm === 'dilithium5' ? 'ML-DSA-87' : nat.algorithm} + secp256k1`
                : nat.hybrid
                  ? nat.hybrid
                  : 'no pqc_hybrid_verify event in this transaction'}
            </dd>
            {nat.memo && (
              <>
                <dt>Memo</dt>
                <dd className="ag-mono">{nat.memo}</dd>
              </>
            )}
            {nat.rawLog && (
              <>
                <dt>Chain log</dt>
                <dd className="ag-mono">{nat.rawLog}</dd>
              </>
            )}
          </dl>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 16 }}>
            <a className="ag-btn ag-btn--primary" href={EXPLORER(nat.hash)} target="_blank" rel="noreferrer">
              <span>Open on the QoreChain explorer</span>
            </a>
            <a className="ag-btn" href={`${REST}/cosmos/tx/v1beta1/txs/${nat.hash}`} target="_blank" rel="noreferrer">
              <span>Raw transaction (JSON)</span>
            </a>
          </div>
          <p style={{ color: 'var(--ag-slate)', marginBottom: 0 }}>The explorer opens on Mainnet: switch its header to <strong>Testnet</strong> to see {shortHash(nat.hash, 8, 6)}.</p>
        </section>
      )}

      <p style={{ marginTop: 32 }}>
        <Link className="ag-tap" to="/judges">All proofs on the judges page</Link>
      </p>
    </main>
  );
}
