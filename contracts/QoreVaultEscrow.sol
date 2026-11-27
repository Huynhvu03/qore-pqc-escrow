// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IQorePQC {
    function pqcVerify(
        bytes calldata pubkey,
        bytes calldata signature,
        bytes calldata message
    ) external view returns (bool);

    function pqcKeyStatus(
        address account
    ) external view returns (bool registered, uint8 algorithmId, bytes memory pubkey);
}

/**
 * @title QoreVaultEscrow
 * @notice Post-Quantum protected EVM escrow using QoreChain's ML-DSA-87 precompile (0x...0a01).
 *         Every sensitive action (release or post-deadline refund) requires a valid ML-DSA-87 signature
 *         bound to (chainId, contract, escrowId, nonce, action) to prevent replay and ECDSA-only compromise.
 */
contract QoreVaultEscrow {
    // Lowercase precompile addresses required by Solidity compiler
    address public constant PQC_VERIFY_PRECOMPILE = 0x0000000000000000000000000000000000000a01;
    address public constant PQC_KEY_STATUS_PRECOMPILE = 0x0000000000000000000000000000000000000a02;

    uint256 public constant MLDSA87_PUBKEY_LEN = 2592;
    uint256 public constant MLDSA87_SIG_LEN = 4627;

    enum Status {
        Open,
        Released,
        Refunded
    }

    struct Escrow {
        address depositor;
        address beneficiary;
        uint256 amount;
        uint64 deadline;
        uint64 nonce;
        Status status;
        bytes32 pqcPubkeyHash;
    }

    uint256 public nextEscrowId;
    mapping(uint256 => Escrow) public escrows;
    uint256 private _locked = 1;

    event EscrowCreated(
        uint256 indexed escrowId,
        address indexed depositor,
        address indexed beneficiary,
        uint256 amount,
        uint64 deadline,
        bytes32 pqcPubkeyHash
    );
    event EscrowReleased(uint256 indexed escrowId, address indexed beneficiary, uint256 amount);
    event EscrowRefunded(uint256 indexed escrowId, address indexed depositor, uint256 amount);

    error ReentrancyGuard();
    error InvalidAmount();
    error InvalidAddress();
    error InvalidDeadline();
    error InvalidPqcKeyLength();
    error InvalidPqcSignatureLength();
    error EscrowNotOpen();
    error Unauthorized();
    error DeadlineNotReached();
    error PqcKeyMismatch();
    error PqcVerificationFailed();
    error TransferFailed();

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrancyGuard();
        _locked = 2;
        _;
        _locked = 1;
    }

    function createEscrow(
        address beneficiary,
        uint64 deadline,
        bytes calldata pqcPubkey
    ) external payable returns (uint256 escrowId) {
        if (msg.value == 0) revert InvalidAmount();
        if (beneficiary == address(0) || beneficiary == msg.sender) revert InvalidAddress();
        if (deadline <= block.timestamp) revert InvalidDeadline();
        if (pqcPubkey.length != MLDSA87_PUBKEY_LEN) revert InvalidPqcKeyLength();

        escrowId = nextEscrowId++;
        bytes32 pubkeyHash = keccak256(pqcPubkey);

        escrows[escrowId] = Escrow({
            depositor: msg.sender,
            beneficiary: beneficiary,
            amount: msg.value,
            deadline: deadline,
            nonce: 0,
            status: Status.Open,
            pqcPubkeyHash: pubkeyHash
        });

        emit EscrowCreated(escrowId, msg.sender, beneficiary, msg.value, deadline, pubkeyHash);
    }

    function buildActionMessage(
        uint256 escrowId,
        uint64 nonce,
        string memory action
    ) public view returns (bytes memory) {
        return abi.encodePacked(
            "QoreVaultEscrow:v1:",
            block.chainid,
            address(this),
            escrowId,
            nonce,
            action
        );
    }

    function releaseWithPqc(
        uint256 escrowId,
        bytes calldata pqcPubkey,
        bytes calldata pqcSignature
    ) external nonReentrant {
        Escrow storage e = escrows[escrowId];
        if (e.status != Status.Open) revert EscrowNotOpen();
        if (msg.sender != e.depositor) revert Unauthorized();
        if (pqcPubkey.length != MLDSA87_PUBKEY_LEN) revert InvalidPqcKeyLength();
        if (pqcSignature.length != MLDSA87_SIG_LEN) revert InvalidPqcSignatureLength();
        if (keccak256(pqcPubkey) != e.pqcPubkeyHash) revert PqcKeyMismatch();

        bytes memory message = buildActionMessage(escrowId, e.nonce, "RELEASE");
        bool ok = IQorePQC(PQC_VERIFY_PRECOMPILE).pqcVerify(pqcPubkey, pqcSignature, message);
        if (!ok) revert PqcVerificationFailed();

        uint256 payout = e.amount;
        address recipient = e.beneficiary;
        e.status = Status.Released;
        e.nonce += 1;

        (bool sent, ) = recipient.call{value: payout}("");
        if (!sent) revert TransferFailed();

        emit EscrowReleased(escrowId, recipient, payout);
    }

    function refundWithPqc(
        uint256 escrowId,
        bytes calldata pqcPubkey,
        bytes calldata pqcSignature
    ) external nonReentrant {
        Escrow storage e = escrows[escrowId];
        if (e.status != Status.Open) revert EscrowNotOpen();
        if (msg.sender != e.depositor) revert Unauthorized();
        if (block.timestamp < e.deadline) revert DeadlineNotReached();
        if (pqcPubkey.length != MLDSA87_PUBKEY_LEN) revert InvalidPqcKeyLength();
        if (pqcSignature.length != MLDSA87_SIG_LEN) revert InvalidPqcSignatureLength();
        if (keccak256(pqcPubkey) != e.pqcPubkeyHash) revert PqcKeyMismatch();

        bytes memory message = buildActionMessage(escrowId, e.nonce, "REFUND");
        bool ok = IQorePQC(PQC_VERIFY_PRECOMPILE).pqcVerify(pqcPubkey, pqcSignature, message);
        if (!ok) revert PqcVerificationFailed();

        uint256 refundAmount = e.amount;
        address recipient = e.depositor;
        e.status = Status.Refunded;
        e.nonce += 1;

        (bool sent, ) = recipient.call{value: refundAmount}("");
        if (!sent) revert TransferFailed();

        emit EscrowRefunded(escrowId, recipient, refundAmount);
    }

    function checkAccountPqcStatus(
        address account
    ) external view returns (bool registered, uint8 algorithmId, bytes memory pubkey) {
        return IQorePQC(PQC_KEY_STATUS_PRECOMPILE).pqcKeyStatus(account);
    }
}
