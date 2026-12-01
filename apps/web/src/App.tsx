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


/** QoreX's native lane: hybrid secp256k1 + ML-DSA-87 signing through the wallet. */
type QoreXNative = {
  capabilities?: () => Promise<string[]> | string[];
  enable: (chainId: string) => Promise<unknown>;
  getKey?: (chainId: string) => Promise<{ bech32Address?: string; address?: string }>;
  signAndBroadcast: (chainId: string, msgs: unknown[], fee?: unknown) => Promise<unknown>;
};

function qorexNative(): QoreXNative | undefined {
  return (window as unknown as { qorex?: { native?: QoreXNative } }).qorex?.native;
}

/**
 * One real native-lane transaction signed by QoreX: a 1 uqor send to the
 * wallet's own address. The hash is shown only after the wallet returns it,
 * and the README cites it only after it is mined.
 */
function QoreXHybridSend({ address }: { address: `0x${string}` }) {
  const [state, setState] = useState<"idle" | "busy" | "sent" | "failed">("idle");
  const [detail, setDetail] = useState<string>("");
  const native = qorexNative();

  const send = async () => {
    if (!native) return;
    setState("busy");
    setDetail("");
    try {
      const caps = await native.capabilities?.();
      const key = await native.getKey?.("qorechain-diana");
      const from = key?.bech32Address ?? key?.address;
      if (!from) throw new Error("QoreX returned no address for qorechain-diana.");
      await native.enable("qorechain-diana");
      const res = (await native.signAndBroadcast(
        "qorechain-diana",
        [
          {
            typeUrl: "/cosmos.bank.v1beta1.MsgSend",
            value: { fromAddress: from, toAddress: from, amount: [{ denom: "uqor", amount: "1" }] },
          },
        ],
        "auto",
      )) as { transactionHash?: string; hash?: string; code?: number } | string;
      const hash = typeof res === "string" ? res : res.transactionHash ?? res.hash ?? "";
      setState("sent");
      setDetail(`${hash}${caps ? ` (capabilities: ${caps.join(", ")})` : ""}`);
    } catch (err) {
      setState("failed");
      setDetail(err instanceof Error ? err.message : String(err));
    }
  };

  if (!native) {
    return <p>QoreX is not in this browser, so the native-lane hybrid send is unavailable here.</p>;
  }
  return (
    <div>
      <button type="button" disabled={state === "busy"} onClick={send}>
        {state === "busy" ? "Signing in QoreX..." : "Sign a 1 uqor send with QoreX (hybrid)"}
      </button>
      {state === "sent" && <p>Wallet returned: {detail}</p>}
      {state === "failed" && <p>Not sent: {detail}</p>}
      <p style={{ fontSize: 13, color: "#555" }}>
        Uses window.qorex.native.signAndBroadcast on qorechain-diana: the wallet signs on the native lane with
        secp256k1 and ML-DSA-87 together, so the transaction carries the hybrid signature the chain requires.
        Address shown by the wallet: {address}.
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
          <QoreXHybridSend address={address} />
        </section>
      ) : (
        <p>Connect a wallet to read your account.</p>
      )}
    </main>
  );
}
