/**
 * live-escrow-e2e.mjs — Bài 4 live verification on QoreChain testnet (Diana).
 *
 * End-to-end proof that the deployed QoreVaultEscrow enforces the pqcVerify
 * precompile (0x...0a01) on a real release:
 *   1. Opens a SCOPED EVM window restricted to the deployed escrow contract
 *      (deploy-first, then scope — per docs/AUDIT.md), hybrid-signed.
 *   2. Creates a 0.05 QOR escrow from the agent account, committing the
 *      agent's registered ML-DSA-87 public key (2,592 B).
 *   3. Reads the exact action-message bytes from the contract
 *      (buildActionMessage), signs them with the agent's ML-DSA-87 secret
 *      key, and calls releaseWithPqc — the chain's 0x...0a01 precompile
 *      verifies the 4,627 B signature before funds move.
 *   4. Checks the beneficiary balance delta and the escrow status, then
 *      closes the window.
 *
 * Credentials come from the agent .env via `node --env-file=` — nothing
 * secret is printed or written to disk.
 *
 * Run: node --env-file=../agent/.env scripts/live-escrow-e2e.mjs
 */
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  closeEvmWindowMsg,
  fetchPqcStatus,
  isRegisteredPqcKey,
  openEvmWindowMsg,
  pqcSign,
  pqcVerify,
  unifiedAccountFromSeed,
} from "@qorechain/sdk";
import { evmWindowStatus } from "@qorechain/evm";
import { ethers } from "ethers";
import { readFileSync } from "node:fs";

const REST = "https://api-testnet.qore.host";
const RPC = "https://rpc-testnet.qore.host";
const EVM_RPC = "https://evm-testnet.qore.host";
const CHAIN_ID = "qorechain-diana";
const ESCROW_ADDRESS = "0x874E1C19A81688AC4AE91b3A53A4b773C34F0ad6";
const BENEFICIARY = "0x9ddbe107adc6d112ed2260a2e720b3204ab8c295"; // owner's testnet EVM wallet
const AMOUNT = ethers.parseEther("0.05");
const NATIVE_FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };

const big = (_k, v) => (typeof v === "bigint" ? v.toString() : v);

async function accountSequence(address) {
  const res = await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${address}`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = await res.json();
  const acc = body.account?.base_account ?? body.account ?? {};
  return {
    accountNumber: BigInt(acc.account_number ?? "0"),
    sequence: BigInt(acc.sequence ?? "0"),
  };
}

async function broadcastHybrid(acc, messages) {
  const { accountNumber, sequence } = await accountSequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: "hybrid", rest: REST });
  const transport = await StargateClient.connect(RPC);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: CHAIN_ID,
      accountNumber,
      sequence,
      fee: NATIVE_FEE,
      messages,
    });
    return res.transactionHash;
  } finally {
    transport.disconnect();
  }
}

async function waitWindowLive(address, tries = 15) {
  for (let i = 0; i < tries; i++) {
    const w = await evmWindowStatus({ rest: REST, address });
    if (w.live) return w;
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("window did not go live in time");
}

async function main() {
  const key = (process.env.PRIVATE_KEY || "").trim();
  const recoveryCode = (process.env.QORE_PQC_RECOVERY_CODE || "").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(key) || !recoveryCode) {
    throw new Error("PRIVATE_KEY / QORE_PQC_RECOVERY_CODE missing in env");
  }
  const acc = unifiedAccountFromSeed(Uint8Array.from(Buffer.from(key.slice(2), "hex")), {
    recoveryCode,
  });
  console.log("agent cosmos:", acc.cosmos);
  console.log("agent evm:   ", acc.evm);

  const pqc = await fetchPqcStatus({ rest: REST, address: acc.cosmos });
  if (!isRegisteredPqcKey(pqc, acc.pqc.publicKey)) {
    throw new Error("registered on-chain PQC key does not match this account's key");
  }
  console.log("on-chain PQC key registered and matches local key: true");
  console.log("ML-DSA-87 pubkey bytes:", acc.pqc.publicKey.length);

  // 1) Scoped window: only the deployed escrow contract may be called.
  const openTx = await broadcastHybrid(acc, [
    openEvmWindowMsg({
      sender: acc.cosmos,
      blocks: 6000n,
      maxTxs: 10n,
      maxValue: 1_000_000n,
      allowedTargets: [ESCROW_ADDRESS],
    }),
  ]);
  console.log("scoped-window open tx:", openTx);
  const w = await waitWindowLive(acc.cosmos);
  console.log("window live:", JSON.stringify(w, big));

  // 2) Create escrow + release with a real ML-DSA-87 signature.
  const provider = new ethers.JsonRpcProvider(EVM_RPC);
  const wallet = new ethers.Wallet(key, provider);
  const artifact = JSON.parse(
    readFileSync(new URL("../artifacts/contracts/QoreVaultEscrow.sol/QoreVaultEscrow.json", import.meta.url), "utf8"),
  );
  const escrow = new ethers.Contract(ESCROW_ADDRESS, artifact.abi, wallet);
  const pubkeyHex = "0x" + Buffer.from(acc.pqc.publicKey).toString("hex");

  const escrowId = await escrow.nextEscrowId();
  console.log("creating escrow id:", escrowId.toString());
  const benBefore = await provider.getBalance(BENEFICIARY);
  const deadline = Math.floor(Date.now() / 1000) + 3600;
  const createTx = await escrow.createEscrow(BENEFICIARY, deadline, pubkeyHex, { value: AMOUNT });
  const createReceipt = await createTx.wait();
  console.log("createEscrow tx:", createTx.hash, "| block:", createReceipt.blockNumber, "| status:", createReceipt.status);

  const messageHex = await escrow.buildActionMessage(escrowId, 0n, "RELEASE");
  const messageBytes = ethers.getBytes(messageHex);
  const signature = pqcSign(acc.pqc.secretKey, messageBytes);
  console.log("ML-DSA-87 signature bytes:", signature.length);
  console.log("local pqcVerify sanity:", pqcVerify(acc.pqc.publicKey, messageBytes, signature));
  const sigHex = "0x" + Buffer.from(signature).toString("hex");

  const releaseTx = await escrow.releaseWithPqc(escrowId, pubkeyHex, sigHex);
  const releaseReceipt = await releaseTx.wait();
  console.log("releaseWithPqc tx:", releaseTx.hash, "| block:", releaseReceipt.blockNumber, "| status:", releaseReceipt.status);
  const releasedEvent = releaseReceipt.logs
    .map((l) => {
      try { return escrow.interface.parseLog(l); } catch { return null; }
    })
    .find((e) => e && e.name === "EscrowReleased");
  console.log("EscrowReleased event:", releasedEvent ? JSON.stringify(releasedEvent.args, big) : "NOT FOUND");

  const stored = await escrow.escrows(escrowId);
  console.log("escrow status after release (0=Open,1=Released,2=Refunded):", stored[5].toString());
  const benAfter = await provider.getBalance(BENEFICIARY);
  console.log("beneficiary delta (wei):", (benAfter - benBefore).toString(), "| expected:", AMOUNT.toString());

  // 3) Close the scoped window.
  const closeTx = await broadcastHybrid(acc, [closeEvmWindowMsg(acc.cosmos)]);
  console.log("scoped-window close tx:", closeTx);
  const wAfter = await evmWindowStatus({ rest: REST, address: acc.cosmos });
  console.log("window after close: found =", wAfter.found, "| live =", wAfter.live);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
