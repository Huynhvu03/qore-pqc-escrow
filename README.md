# QoreVault Escrow

Post-quantum protected EVM Escrow dApp on QoreChain (`qorechain-diana`) for the **Post-Quantum dApp** track.

## Features

- **`pqcVerify` Precompile Guard (`0x0000000000000000000000000000000000000a01`)**: Sensitive escrow release and post-deadline refund actions require an on-chain verified **ML-DSA-87** signature (`2,592B` public key, `4,627B` signature).
- **`pqcKeyStatus` Precompile Lookup (`0x0000000000000000000000000000000000000a02`)**: Inspect any EVM account's post-quantum key registration status.
- **Scoped EVM Window Ready**: Designed to deploy first and then restrict agent/caller permissions to the deployed contract via `openEvmWindowMessage` (`@qorechain/evm/window`).
- **Hardhat Test Suite & Audit Docs**: 7 Hardhat unit tests covering valid release, fail-closed PQC verification, key mismatch, replay protection, unauthorized access, post-deadline refund, and `pqcKeyStatus`. See [docs/AUDIT.md](./docs/AUDIT.md).

## Kits & Libraries Used

- `@qorechain/evm` (`0.14.0`) — QoreChain EVM precompile bindings (`pqcVerify`, `pqcKeyStatus`) & Scoped EVM window helpers
- `@qorechain/pqc` (`0.2.3`) — Client-side ML-DSA-87 key generation and signing
- `@qorechain/react` (`0.14.0`) & `@qorechain/sdk` (`0.14.0`) — QoreX wallet connection and testnet balance hooks
- `hardhat` & `@nomicfoundation/hardhat-toolbox` — Solidity `0.8.24` compilation and automated test suite

## Run & Test

```bash
npm install
npm test
npm run build
```

## License

MIT — see [LICENSE](./LICENSE).
