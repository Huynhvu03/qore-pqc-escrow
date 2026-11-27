const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deploying QoreVaultEscrow with account:", deployer.address);

  const Escrow = await hre.ethers.getContractFactory("QoreVaultEscrow");
  const escrow = await Escrow.deploy();
  await escrow.waitForDeployment();

  const addr = await escrow.getAddress();
  const tx = escrow.deploymentTransaction();
  console.log("QoreVaultEscrow deployed at:", addr);
  console.log("Deployment txHash:", tx ? tx.hash : "unknown");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
