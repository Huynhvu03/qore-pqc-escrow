import { useState } from "react";
import {
  ConnectButton,
  PqcStatusBadge,
  QuantumSafeBadge,
  useAccount,
  useBalance,
} from "@qorechain/react";
import { mldsa87 } from "@qorechain/pqc";
import {
  createEvmClient,
  pqcKeyStatus,
  pqcVerify,
  qorechainTestnet,
  PRECOMPILE_ADDRESSES,
} from "@qorechain/evm";

const toHex = (bytes: Uint8Array): `0x${string}` =>
  `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;

export default function App() {
  const { address, isConnected } = useAccount();
  const { data: balanceCoin } = useBalance(address, { denom: "uqor" });
  const balanceText = balanceCoin
    ? `${(Number(balanceCoin.amount) / 1_000_000).toFixed(4)} QOR`
    : undefined;

  const [contractAddr, setContractAddr] = useState("");
  const [beneficiary, setBeneficiary] = useState("0x000000000000000000000000000000000000dEaD");
  const [amountQor, setAmountQor] = useState("0.25");
  const [pqKeys, setPqKeys] = useState<{ publicKey: Uint8Array; secretKey: Uint8Array } | null>(null);
  const [sigHex, setSigHex] = useState<string | null>(null);
  const [precompileResult, setPrecompileResult] = useState<string | null>(null);
  const [lookupAddr, setLookupAddr] = useState("");
  const [statusLog, setStatusLog] = useState<string | null>(null);

  const handleGenPqc = () => {
    const kp = mldsa87.keygen();
    setPqKeys(kp);
    setSigHex(null);
    setPrecompileResult(null);
    setStatusLog(`Generated ML-DSA-87 keypair (pk=${kp.publicKey.length}B, sk=${kp.secretKey.length}B).`);
  };

  const handleSignAction = () => {
    if (!pqKeys) {
      setStatusLog("Generate ML-DSA-87 keypair first.");
      return;
    }
    const msg = new TextEncoder().encode(
      `QoreVaultEscrow:v1:${qorechainTestnet.id}:${contractAddr || "0x0000"}:0:0:RELEASE`
    );
    const sig = mldsa87.sign(pqKeys.secretKey, msg);
    setSigHex(toHex(sig));
    setStatusLog(`Signed RELEASE action with ML-DSA-87 (${sig.length} bytes). Ready for 0x...0a01 pqcVerify.`);
  };

  const handleVerifyPrecompile = async () => {
    if (!pqKeys || !sigHex) {
      setStatusLog("Generate keys and sign an action first.");
      return;
    }
    setStatusLog("Calling QoreChain EVM precompile pqcVerify (0x...0a01)...");
    try {
      const evm = await createEvmClient({ rpcUrl: qorechainTestnet.rpcUrls.default.http[0] });
      const msgBytes = new TextEncoder().encode(
        `QoreVaultEscrow:v1:${qorechainTestnet.id}:${contractAddr || "0x0000"}:0:0:RELEASE`
      );
      const valid = await pqcVerify(evm.publicClient, {
        pubkey: toHex(pqKeys.publicKey),
        signature: sigHex as `0x${string}`,
        message: toHex(msgBytes),
      });
      setPrecompileResult(valid ? "PASS — Precompile pqcVerify returned true" : "FAIL — Invalid PQC signature");
      setStatusLog("Precompile call completed.");
    } catch (err) {
      setPrecompileResult(`RPC check error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleLookupKeyStatus = async () => {
    const target = lookupAddr.trim();
    if (!target.startsWith("0x")) {
      setStatusLog("Enter an EVM 0x... address to query pqcKeyStatus (0x...0a02).");
      return;
    }
    setStatusLog("Querying 0x...0a02 pqcKeyStatus...");
    try {
      const evm = await createEvmClient({ rpcUrl: qorechainTestnet.rpcUrls.default.http[0] });
      const st = await pqcKeyStatus(evm.publicClient, target as `0x${string}`);
      setStatusLog(
        `pqcKeyStatus(${target}): registered=${st.registered}, algorithmId=${st.algorithmId}, pubkeyLen=${(st.pubkey.length - 2) / 2}B`
      );
    } catch (err) {
      setStatusLog(`Lookup error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="logo">QV</div>
          <div>
            <h1>QoreVault Escrow</h1>
            <p className="subtitle">
              Post-Quantum Protected EVM Escrow · pqcVerify (0x...0a01) · Scoped EVM Window
            </p>
          </div>
        </div>
        <div className="wallet-bar">
          <PqcStatusBadge />
          <QuantumSafeBadge />
          {isConnected && balanceText && <span className="balance-pill">{balanceText}</span>}
          <ConnectButton />
        </div>
      </header>

      <section className="grid-two">
        <div className="card">
          <h2>1. Escrow Parameters &amp; ML-DSA-87 Guard</h2>
          <p className="muted">
            Every release or post-deadline refund in <code>QoreVaultEscrow.sol</code> requires an ML-DSA-87
            signature verified on-chain via <code>{PRECOMPILE_ADDRESSES.pqcVerify}</code>.
          </p>
          <label>
            Deployed QoreVaultEscrow Address (for Scoped EVM Window)
            <input
              type="text"
              placeholder="0x..."
              value={contractAddr}
              onChange={(e) => setContractAddr(e.target.value)}
            />
          </label>
          <label>
            Beneficiary EVM Address
            <input type="text" value={beneficiary} onChange={(e) => setBeneficiary(e.target.value)} />
          </label>
          <label>
            Escrow Amount (QOR)
            <input type="text" value={amountQor} onChange={(e) => setAmountQor(e.target.value)} />
          </label>

          <div className="actions-row">
            <button className="primary" onClick={handleGenPqc}>
              Generate ML-DSA-87 Key
            </button>
            <button className="secondary" disabled={!pqKeys} onClick={handleSignAction}>
              Sign RELEASE Action
            </button>
            <button className="secondary" disabled={!sigHex} onClick={handleVerifyPrecompile}>
              Verify on 0x...0a01
            </button>
          </div>

          {pqKeys && (
            <div className="kv-box">
              <div>
                <strong>ML-DSA-87 Public Key ({pqKeys.publicKey.length}B):</strong>{" "}
                <code>{toHex(pqKeys.publicKey).slice(0, 50)}...</code>
              </div>
              {sigHex && (
                <div>
                  <strong>ML-DSA-87 Signature ({(sigHex.length - 2) / 2}B):</strong>{" "}
                  <code>{sigHex.slice(0, 50)}...</code>
                </div>
              )}
            </div>
          )}
          {precompileResult && (
            <div className={`status-box ${precompileResult.startsWith("PASS") ? "ok" : "err"}`}>
              {precompileResult}
            </div>
          )}
        </div>

        <div className="card">
          <h2>2. Precompile Key Status &amp; Scoped EVM Window</h2>
          <p className="muted">
            Query <code>pqcKeyStatus</code> at <code>{PRECOMPILE_ADDRESSES.pqcKeyStatus}</code> on QoreChain EVM
            Testnet (<code>{qorechainTestnet.rpcUrls.default.http[0]}</code>).
          </p>
          <div className="field-row">
            <input
              type="text"
              placeholder="0x... EVM address"
              value={lookupAddr}
              onChange={(e) => setLookupAddr(e.target.value)}
            />
            <button className="primary" onClick={handleLookupKeyStatus}>
              Check pqcKeyStatus
            </button>
          </div>
          {statusLog && <div className="status-box info">{statusLog}</div>}
          <div className="kv-box">
            <strong>Security Guarantees:</strong>
            <span>• Classical ECDSA compromise alone cannot release or refund funds.</span>
            <span>• Replay-protected payload: chainId + contract + escrowId + nonce + action.</span>
            <span>• Scoped EVM window restricts agent/caller to deployed escrow address only.</span>
          </div>
        </div>
      </section>
    </div>
  );
}
