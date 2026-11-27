# QCAI Security Audit & Post-Quantum Design Notes

## Post-Quantum Protection Architecture

`QoreVaultEscrow` protects sensitive state-changing actions (`releaseWithPqc` and `refundWithPqc`) with **ML-DSA-87** signature verification via QoreChain's native EVM precompile:

- **`pqcVerify` (`0x0000000000000000000000000000000000000a01`)**: Called on-chain inside `releaseWithPqc` and `refundWithPqc`. Even if an attacker compromises the depositor's classical ECDSA key, they cannot release or refund escrowed funds without a valid 4,627-byte ML-DSA-87 signature matching the committed `pqcPubkeyHash`.
- **`pqcKeyStatus` (`0x0000000000000000000000000000000000000a02`)**: Exposed via `checkAccountPqcStatus(address)` so the UI and callers can verify an account's registered post-quantum key status on `qorechain-diana`.

## Security Controls & Test Coverage (`test/QoreVaultEscrow.test.ts`)

1. **Replay & Cross-Chain Protection**: `buildActionMessage(escrowId, nonce, action)` binds every ML-DSA-87 signature to `"QoreVaultEscrow:v1:"`, `block.chainid`, `address(this)`, `escrowId`, `nonce`, and action string (`"RELEASE"` / `"REFUND"`). Covered by double-release revert test (`EscrowNotOpen`).
2. **Reentrancy & CEI Pattern**: `nonReentrant` modifier + state updates (`status`, `nonce`) applied before external `.call{value: ...}("")`.
3. **Fail-Closed Verification**: Strict length checks (`2592` pubkey, `4627` sig), `keccak256(pqcPubkey) == e.pqcPubkeyHash`, and immediate revert on `pqcVerify == false` (`PqcVerificationFailed`). Covered by mismatch & invalid signature tests.
4. **Access Control & Deadline Enforcement**: Only `depositor` can trigger release/refund; refunds revert prior to `deadline` (`DeadlineNotReached`).

## Scoped EVM Window

Per QoreChain guidelines, `QoreVaultEscrow` is deployed **before** opening a scoped EVM window, and the deployed contract address is listed in `allowed_targets` (calls made internally by the contract to `0x...0a01` and `0x...0a02` do not need to be listed in `allowed_targets`).

## Two-Stage QCAI Audit Reports

- `docs/audit/` stores the Stage 1 and Stage 2 QCAI PDF reports (generated with the Ethereum EVM/Solidity setting).
- Any QCAI "not scored for quantum-readiness" notice under generic EVM settings reflects that the generic scanner does not parse QoreChain's `0x...0a01` precompile; the PQC design and test coverage above document how `pqcVerify` and `pqcKeyStatus` are enforced.
