const { expect } = require("chai");
const hre = require("hardhat");

describe("QoreVaultEscrow", function () {
  const PQC_VERIFY_ADDR = "0x0000000000000000000000000000000000000a01";
  const PQC_STATUS_ADDR = "0x0000000000000000000000000000000000000a02";

  const makePubkey = (fill = 0xaa) => "0x" + Buffer.alloc(2592, fill).toString("hex");
  const makeSig = (firstByte) => {
    const buf = Buffer.alloc(4627, 0x11);
    buf[0] = firstByte;
    return "0x" + buf.toString("hex");
  };

  async function deployFixture() {
    const [depositor, beneficiary, attacker] = await hre.ethers.getSigners();
    const Mock = await hre.ethers.getContractFactory("MockQorePQC");
    const mock = await Mock.deploy();
    const deployedCode = await hre.ethers.provider.getCode(await mock.getAddress());
    await hre.network.provider.send("hardhat_setCode", [PQC_VERIFY_ADDR, deployedCode]);
    await hre.network.provider.send("hardhat_setCode", [PQC_STATUS_ADDR, deployedCode]);

    const Escrow = await hre.ethers.getContractFactory("QoreVaultEscrow");
    const escrow = await Escrow.deploy();
    return { escrow, depositor, beneficiary, attacker };
  }

  it("creates escrow and releases funds with valid ML-DSA-87 signature", async () => {
    const { escrow, depositor, beneficiary } = await deployFixture();
    const latest = await hre.ethers.provider.getBlock("latest");
    const deadline = (latest?.timestamp ?? 0) + 3600;
    const pubkey = makePubkey(0xaa);
    const amount = hre.ethers.parseEther("1.5");

    await expect(
      escrow.connect(depositor).createEscrow(beneficiary.address, deadline, pubkey, { value: amount })
    ).to.emit(escrow, "EscrowCreated");

    const before = await hre.ethers.provider.getBalance(beneficiary.address);
    await expect(escrow.connect(depositor).releaseWithPqc(0, pubkey, makeSig(0x01))).to.emit(
      escrow,
      "EscrowReleased"
    );
    const after = await hre.ethers.provider.getBalance(beneficiary.address);
    expect(after - before).to.equal(amount);
  });

  it("reverts release when pqcVerify fails (fail-closed)", async () => {
    const { escrow, depositor, beneficiary } = await deployFixture();
    const latest = await hre.ethers.provider.getBlock("latest");
    const deadline = (latest?.timestamp ?? 0) + 3600;
    const pubkey = makePubkey(0xaa);

    await escrow.connect(depositor).createEscrow(beneficiary.address, deadline, pubkey, {
      value: hre.ethers.parseEther("1.0"),
    });

    await expect(
      escrow.connect(depositor).releaseWithPqc(0, pubkey, makeSig(0x00))
    ).to.be.revertedWithCustomError(escrow, "PqcVerificationFailed");
  });

  it("reverts release with mismatched PQC pubkey", async () => {
    const { escrow, depositor, beneficiary } = await deployFixture();
    const latest = await hre.ethers.provider.getBlock("latest");
    const deadline = (latest?.timestamp ?? 0) + 3600;

    await escrow.connect(depositor).createEscrow(beneficiary.address, deadline, makePubkey(0xaa), {
      value: hre.ethers.parseEther("1.0"),
    });

    await expect(
      escrow.connect(depositor).releaseWithPqc(0, makePubkey(0xbb), makeSig(0x01))
    ).to.be.revertedWithCustomError(escrow, "PqcKeyMismatch");
  });

  it("blocks replay / double release on already released escrow", async () => {
    const { escrow, depositor, beneficiary } = await deployFixture();
    const latest = await hre.ethers.provider.getBlock("latest");
    const deadline = (latest?.timestamp ?? 0) + 3600;
    const pubkey = makePubkey(0xaa);

    await escrow.connect(depositor).createEscrow(beneficiary.address, deadline, pubkey, {
      value: hre.ethers.parseEther("1.0"),
    });
    await escrow.connect(depositor).releaseWithPqc(0, pubkey, makeSig(0x01));

    await expect(
      escrow.connect(depositor).releaseWithPqc(0, pubkey, makeSig(0x01))
    ).to.be.revertedWithCustomError(escrow, "EscrowNotOpen");
  });

  it("blocks unauthorized caller from releasing", async () => {
    const { escrow, depositor, beneficiary, attacker } = await deployFixture();
    const latest = await hre.ethers.provider.getBlock("latest");
    const deadline = (latest?.timestamp ?? 0) + 3600;
    const pubkey = makePubkey(0xaa);

    await escrow.connect(depositor).createEscrow(beneficiary.address, deadline, pubkey, {
      value: hre.ethers.parseEther("1.0"),
    });

    await expect(
      escrow.connect(attacker).releaseWithPqc(0, pubkey, makeSig(0x01))
    ).to.be.revertedWithCustomError(escrow, "Unauthorized");
  });

  it("allows refund only after deadline with valid PQC signature", async () => {
    const { escrow, depositor, beneficiary } = await deployFixture();
    const latest = await hre.ethers.provider.getBlock("latest");
    const deadline = (latest?.timestamp ?? 0) + 120;
    const pubkey = makePubkey(0xaa);

    await escrow.connect(depositor).createEscrow(beneficiary.address, deadline, pubkey, {
      value: hre.ethers.parseEther("2.0"),
    });

    await expect(
      escrow.connect(depositor).refundWithPqc(0, pubkey, makeSig(0x01))
    ).to.be.revertedWithCustomError(escrow, "DeadlineNotReached");

    await hre.network.provider.send("evm_increaseTime", [180]);
    await hre.network.provider.send("evm_mine");

    await expect(escrow.connect(depositor).refundWithPqc(0, pubkey, makeSig(0x01))).to.emit(
      escrow,
      "EscrowRefunded"
    );
  });

  it("queries pqcKeyStatus precompile (0x...0a02)", async () => {
    const { escrow, depositor } = await deployFixture();
    const [registered, algId, pk] = await escrow.checkAccountPqcStatus(depositor.address);
    expect(registered).to.equal(true);
    expect(algId).to.equal(1);
    expect(pk.length).to.be.greaterThan(0);
  });
});
