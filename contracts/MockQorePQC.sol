// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @dev Local Hardhat mock for QoreChain PQC precompiles (0x...0a01 & 0x...0a02).
 *      Accepts signatures whose first byte is 0x01 and rejects 0x00 so unit tests
 *      can verify both valid and fail-closed revert paths deterministically.
 */
contract MockQorePQC {
    function pqcVerify(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external pure returns (bool) {
        if (pubkey.length != 2592 || signature.length != 4627 || message.length == 0) {
            return false;
        }
        return signature[0] == 0x01;
    }

    function pqcKeyStatus(
        address account
    ) external pure returns (bool registered, uint8 algorithmId, bytes memory pubkey) {
        if (account == address(0)) {
            return (false, 0, "");
        }
        return (true, 1, new bytes(2592));
    }
}
