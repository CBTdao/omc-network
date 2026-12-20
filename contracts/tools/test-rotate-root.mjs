#!/usr/bin/env node
/**
 * EVM verification for the ledger rotation — contracts/tools/rotate-airdrop-root.cjs.
 *
 * The rotation is the one operation that can break every claim at once, so it
 * is tested on a local chain with the real mainnet bytecode: the checks that
 * guard it are the ones that have to be right, because every one of them
 * exists to stop a rotation that would leave the chain and the site naming
 * different trees.
 *
 * What it proves:
 *   1. a signer that does not own the contract is refused;
 *   2. a rotation whose target the site does not publish is refused;
 *   3. a rotation to the root that is already live is refused;
 *   4. a plan that passes all the checks rotates, and the chain carries the
 *      new root afterwards.
 *
 * Usage: node contracts/tools/test-rotate-root.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

const ethers = require(path.join(ROOT, "db", "node_modules", "ethers"));
const ganache = require(path.join(ROOT, "db", "node_modules", "ganache"));
const { planRotation } = require(path.join(HERE, "rotate-airdrop-root.cjs"));

let pass = 0;
let fail = 0;
function ok(cond, msg) {
  if (cond) {
    pass++;
    console.log("  ok  " + msg);
  } else {
    fail++;
    console.log("  FAIL " + msg);
  }
}

function artifact(name) {
  const p = path.join(ROOT, "contracts", ".mainnet-build", `${name}.abi`);
  const b = path.join(ROOT, "contracts", ".mainnet-build", `${name}.bin`);
  return {
    abi: JSON.parse(fs.readFileSync(p, "utf8")),
    bin: fs.readFileSync(b, "utf8").trim(),
  };
}

/* The root is just a 32-byte hash here — the rotation does not care what the
   tree contains, only that the chain and the site agree on it. */
function rootOf(tag) {
  return ethers.keccak256(ethers.toUtf8Bytes(tag));
}

async function refuses(fn, re, msg) {
  try {
    await fn();
    ok(false, msg + " (it was allowed)");
  } catch (e) {
    ok(re.test(String(e.message || e)), `${msg} (${String(e.message || e).slice(0, 70)})`);
  }
}

async function main() {
  const provider = new ethers.BrowserProvider(
    ganache.provider({ logging: { quiet: true }, wallet: { totalAccounts: 4 } })
  );
  const owner = await provider.getSigner(0);
  const stranger = await provider.getSigner(1);
  const ownerAddr = await owner.getAddress();

  const art = artifact("OMCAirdrop");
  const tokenAddr = "0x1957Fbbe0C4C5BCdE7065511cc354bd3a8f7763B";
  const root1 = rootOf("tree-one");
  const root2 = rootOf("tree-two");

  const factory = new ethers.ContractFactory(art.abi, art.bin, owner);
  const drop = await factory.deploy(tokenAddr, root1, ownerAddr, ownerAddr, 1798761600, ownerAddr);
  await drop.waitForDeployment();
  const dropAddr = await drop.getAddress();
  console.log("  contract", dropAddr);
  console.log("  root    ", root1);

  console.log("\n-- refusals --");
  await refuses(
    () =>
      planRotation({
        provider,
        address: dropAddr,
        signer: stranger,
        targetRoot: root2,
        siteRoot: root2,
      }),
    /does not own the contract/,
    "a signer that does not own the contract is refused"
  );

  await refuses(
    () =>
      planRotation({
        provider,
        address: dropAddr,
        signer: owner,
        targetRoot: root2,
        siteRoot: root1,
      }),
    /publish the tree first/,
    "a rotation whose target the site does not publish is refused"
  );

  await refuses(
    () =>
      planRotation({
        provider,
        address: dropAddr,
        signer: owner,
        targetRoot: root1,
        siteRoot: root1,
      }),
    /already carries this root/,
    "rotating to the root that is already live is refused"
  );

  await refuses(
    () =>
      planRotation({
        provider,
        address: dropAddr,
        signer: owner,
        targetRoot: root2,
        siteRoot: null,
      }),
    /publishes no tree/,
    "a rotation with no published tree is refused"
  );

  console.log("\n-- the rotation --");
  const plan = await planRotation({
    provider,
    address: dropAddr,
    signer: owner,
    targetRoot: root2,
    siteRoot: root2,
  });
  ok(plan.target === root2.toLowerCase(), "the plan names the new root");

  const tx = await plan.drop.setMerkleRoot(plan.target);
  await tx.wait();
  const after = await drop.merkleRoot();
  ok(after.toLowerCase() === root2.toLowerCase(), "the chain carries the new root");

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
