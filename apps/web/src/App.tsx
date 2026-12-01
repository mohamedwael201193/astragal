import { ConnectButton } from "@rainbow-me/rainbowkit";
import {
  QORECHAIN_REST_ENDPOINTS,
  classifyEvmWindowRejection,
  qorechainTestnet,
  evmWindowStatus,
  type EvmWindowRejection,
} from "@qorechain/evm";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { formatEther } from "viem";
import { useAccount, useBalance, useBlockNumber, useSendTransaction } from "wagmi";

const REMEDY: Record<EvmWindowRejection, string> = {
  "no-pqc-key": "This account has no registered ML-DSA-87 key. Register one on the native lane first.",
  "no-window": "No EVM authorisation window is open. Open one on the native lane, then retry.",
  exhausted: "The window has run out of blocks, transactions or value. Open a new one.",
  invalid: "The chain refused the window parameters.",
};

/**
 * The REST API of each chain, through the dev server's proxy (vite.config.ts):
 * the public REST endpoints send no CORS headers. Same chains as
 * QORECHAIN_REST_ENDPOINTS.
 */
const REST_PROXY: Record<number, string | undefined> = Object.fromEntries(
  Object.keys(QORECHAIN_REST_ENDPOINTS).map((id) => [
    Number(id),
    Number(id) === qorechainTestnet.id ? "/lcd-testnet" : "/lcd-mainnet",
  ]),
);

/** The account's EVM authorisation window, read over the native-lane REST API. */
function WindowStatus({ address, chainId }: { address: `0x${string}`; chainId: number }) {
  const rest = REST_PROXY[chainId];
  const { data, error, isLoading } = useQuery({
    queryKey: ["evm-window", chainId, address],
    queryFn: () => evmWindowStatus({ rest: rest!, address }),
    enabled: rest !== undefined,
    refetchInterval: 10_000,
  });
  if (!rest) return <p>Unknown network.</p>;
  if (isLoading) return <p>Reading the EVM window...</p>;
  if (error) return <p>Could not read the window: {error.message}</p>;
  if (!data?.found) {
    return <p>EVM window: none. Sending from this account is refused until one is opened.</p>;
  }
  return (
    <p>
      EVM window: {data.live ? "live" : "not usable"} ({data.remainingBlocks.toString()} blocks,{" "}
      {data.remainingTxs.toString()} transactions, {data.remainingValue.toString()} uqor left)
    </p>
  );
}



/** Minimal protobuf for cosmos.bank.v1beta1.MsgSend: from(1) to(2) amount(3, repeated Coin). */
function pbString(field: number, value: string): Uint8Array {
  const body = new TextEncoder().encode(value);
  return concat([new Uint8Array([(field << 3) | 2]), pbVarint(body.length), body]);
}
function pbVarint(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  while (v > 127) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return new Uint8Array(out);
}
function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
/** A Coin message: denom(1) amount(2), both length-delimited strings in cosmos JSON-to-proto form. */
function encodeMsgSend(from: string, to: string, amount: string, denom: string): Uint8Array {
  const coin = concat([pbString(1, denom), pbString(2, amount)]);
  const coinField = concat([new Uint8Array([(3 << 3) | 2]), pbVarint(coin.length), coin]);
  return concat([pbString(1, from), pbString(2, to), coinField]);
}

/** QoreX's native lane: hybrid secp256k1 + ML-DSA-87 signing through the wallet. */
type QoreXResult = { txHash?: string; code?: number; height?: number; shield?: string };
type QoreXNative = {
  capabilities?: string[];
  enable: (chainId: string) => Promise<unknown>;
  getKey?: (chainId: string) => Promise<{ bech32Address?: string; address?: string }>;
  signAndBroadcast: (input: {
    chainId: string;
    messages: { typeUrl: string; value: Uint8Array }[];
    memo?: string;
    gasLimit?: number;
  }) => Promise<QoreXResult>;
};

function qorexNative(): QoreXNative | undefined {
  return (window as unknown as { qorex?: { native?: QoreXNative } }).qorex?.native;
}

/**
 * One real native-lane transaction signed by QoreX: a 1 uqor send to the
 * wallet's own address. The result is shown exactly as the wallet reports it,
 * including `shield`; only "shielded" means the hybrid signature was used.
 */
function QoreXHybridSend() {
  const [state, setState] = useState<"idle" | "busy" | "sent" | "failed">("idle");
  const [detail, setDetail] = useState<string>("");
  const native = qorexNative();
  // QoreX app 1.2.0 declares no capabilities array, so fall back to the method itself.
  const canSign =
    (Array.isArray(native?.capabilities) && native!.capabilities!.includes("signAndBroadcast")) ||
    typeof native?.signAndBroadcast === "function" ||
    typeof (native as unknown as { signArbitrary?: unknown })?.signArbitrary === "function";

  const send = async () => {
    if (!native) return;
    setState("busy");
    setDetail("");
    try {
      await native.enable("qorechain-diana");
      const key = await native.getKey?.("qorechain-diana");
      const from = key?.bech32Address ?? key?.address;
      if (!from) throw new Error("QoreX returned no qorechain-diana address.");
      const bytes = encodeMsgSend(from, from, "1", "uqor");
      const res = await native.signAndBroadcast({
        chainId: "qorechain-diana",
        messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: bytes }],
        memo: "",
        gasLimit: 300000,
      });
      setState("sent");
      setDetail(
        `${res.txHash ?? "no hash returned"} · code ${res.code ?? "?"}${res.height ? ` · height ${res.height}` : ""} · shield ${res.shield ?? "not reported"}`,
      );
    } catch (err) {
      setState("failed");
      setDetail(err instanceof Error ? err.message : String(err));
    }
  };

  if (!native) {
    return <p>QoreX is not in this browser, so the native-lane send is unavailable here.</p>;
  }
  return (
    <div>
      <button type="button" disabled={state === "busy" || !canSign} onClick={send}>
        {state === "busy" ? "Signing in QoreX..." : "Sign a 1 uqor send with QoreX"}
      </button>
      {!canSign && <p>This QoreX build exposes neither signAndBroadcast nor signArbitrary, so the button stays disabled.</p>}
      {state === "sent" && <p>Wallet returned: {detail}</p>}
      {state === "failed" && <p>Not sent: {detail}</p>}
      <p style={{ fontSize: 13, color: "#555" }}>
        Calls window.qorex.native.signAndBroadcast on qorechain-diana with one MsgSend of 1 uqor to the wallet&rsquo;s own
        address. The wallet signs on the native lane with secp256k1 and ML-DSA-87 together; the reply&rsquo;s shield field says
        whether that happened: only &ldquo;shielded&rdquo; is the hybrid signature, &ldquo;downgraded&rdquo; or &ldquo;classical&rdquo; is not.
        QoreX has to be on the Diana testnet in Developer mode.
      </p>
    </div>
  );
}

export function App() {
  const { address, chainId, isConnected } = useAccount();
  const { data: balance } = useBalance({ address });
  const { data: block } = useBlockNumber({ watch: true });
  const send = useSendTransaction();
  const rejection = send.error ? classifyEvmWindowRejection(send.error) : undefined;

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 720, margin: "2rem auto", padding: "0 1rem" }}>
      <h1>QoreChain EVM dApp</h1>
      <ConnectButton />
      <p>Latest block: {block?.toString() ?? "..."}</p>

      {isConnected && address && chainId ? (
        <section>
          <p>
            Account <code>{address}</code> on chain {chainId}
          </p>
          <p>Balance: {balance ? `${formatEther(balance.value)} QOR` : "..."}</p>
          <WindowStatus address={address} chainId={chainId} />
          <button type="button" disabled={send.isPending} onClick={() => send.sendTransaction({ to: address, value: 0n })}>
            Send 0 QOR to yourself
          </button>
          {send.data && <p>Sent: {send.data}</p>}
          {send.error && <p>Refused: {rejection ? REMEDY[rejection] : send.error.message}</p>}
          <QoreXHybridSend />
        </section>
      ) : (
        <p>Connect a wallet to read your account.</p>
      )}
    </main>
  );
}
