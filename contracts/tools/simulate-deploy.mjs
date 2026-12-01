#!/usr/bin/env node
/**
 * End-to-end deployment simulation — mirrors contracts/tools/deploy-mainnet.cjs
 * exactly (same order, same nonce prediction, same constructor arguments) but
 * runs on an in-memory EVM with throwaway addresses.
 *
 * This is the pre-flight gate before mainnet: if this script is green, the real
 * deployment cannot hit a constructor revert, a mis-minted allocation, or an
 * address-prediction mismatch. It also proves every vesting schedule can
 * actually be paid out of the vault balance.
 *
 * Usage:
 *   NODE_PATH=<dir with ethers+ganache> node contracts/tools/simulate-deploy.mjs <build dir>
 */
import { createRequire } from "module";
import path from "path";
import fs from "fs";

const require = createRequire(import.meta.url);
const ganache = require("ganache");
const { ethers } = require("ethers");

const BUILD = path.resolve(process.argv[2] || "contracts/.mainnet-build");
const art = (n) => ({
  abi: JSON.parse(fs.readFileSync(path.join(BUILD, `${n}.abi`), "utf8")),
  bin: fs.readFileSync(path.join(BUILD, `${n}.bin`), "utf8").trim(),
});

const TGE = 1798761600n;          // 2027-01-01 00:00:00 UTC
const DAO_UNLOCK = 2114380800n;   // 2037-01-01 00:00:00 UTC
const D = (days) => BigInt(days) * 86400n;

let pass = 0;
let fail = 0;
const eq = (a, b, msg) => {
  if (a === b) { pass++; console.log(`  ok   ${msg}`); }
  else { fail++; console.log(`  FAIL ${msg} — got ${a}, want ${b}`); }
};
const ok = (c, msg) => eq(!!c, true, msg);

(async () => {
  const raw = ganache.provider({
    logging: { quiet: true },
    wallet: { totalAccounts: 12, defaultBalance: 100000 },
    miner: { blockGasLimit: 60_000_000 },
  });
  const provider = new ethers.BrowserProvider(raw);
  async function setTime(t) {
    // this ganache build treats evm_setTime as milliseconds
    await raw.request({ method: "evm_setTime", params: [Number(t) * 1000] });
    await raw.request({ method: "evm_mine", params: [] });
  }
  await setTime(TGE - 3600n);

  const s = [];
  for (let i = 0; i < 12; i++) s.push(await provider.getSigner(i));
  const dealer = s[0];
  const depAddr = await dealer.getAddress();

  // Stand-ins for the user-supplied addresses.
  const A = {
    computeReservoir: await s[1].getAddress(),
    treasury: await s[2].getAddress(),
    ecoFee: await s[3].getAddress(),
    teamFee: await s[4].getAddress(),
    dao: await s[5].getAddress(),
    inst: await s[6].getAddress(),
    priv: await s[7].getAddress(),
    eco: await s[8].getAddress(),
    team: await s[9].getAddress(),
    // stands in for the multisig that may rotate the airdrop ledger
    owner: await s[10].getAddress(),
  };

  const E = (n) => ethers.parseEther(String(n));

  // --- identical schedule table to deploy-mainnet.cjs -------------------
  const schedules = [
    [A.dao,  E(100_000_000), E(0),         DAO_UNLOCK - TGE, D(1),    "dao-reserve-2037"],
    [A.inst, E(100_000_000), E(5_000_000), D(180),           D(730),  "institutional"],
    [A.priv, E(80_000_000),  E(8_000_000), D(90),            D(548),  "private"],
    [A.eco,  E(150_000_000), E(7_500_000), D(180),           D(1095), "ecosystem"],
    [A.team, E(100_000_000), E(0),         D(365),           D(730),  "team"],
  ];

  const VESTED_TOTAL = schedules.reduce((a, x) => a + x[1], 0n);
  const EXPECTED_VAULT = E(530_000_000);
  eq(VESTED_TOTAL, EXPECTED_VAULT, "schedules total == vault balance (530M)");

  // --- nonce prediction, exactly as the real driver ----------------------
  // Two addresses, not three: OMCAirdrop is deployed in stage 2, after the
  // ledger is frozen, so it is no longer part of the token's constructor.
  const nonce = await provider.getTransactionCount(depAddr);
  const aToken = ethers.getCreateAddress({ from: depAddr, nonce });
  const aVest = ethers.getCreateAddress({ from: depAddr, nonce: nonce + 1 });

  // Custodian of the 20M airdrop slice between stage 1 and stage 2.
  const custodian = await s[11].getAddress();

  const T = art("OMCToken"), V = art("OMCVesting"), Dr = art("OMCAirdrop");

  // --- [1/2] token -------------------------------------------------------
  const token = await new ethers.ContractFactory(T.abi, T.bin, dealer).deploy(
    A.computeReservoir, aVest, aVest, aVest, custodian, aVest, aVest, A.treasury
  );
  await token.waitForDeployment();
  eq(await token.getAddress(), aToken, "[1/2] token address matches prediction");
  eq(await token.totalSupply(), E(1_000_000_000), "totalSupply == 1,000,000,000");
  eq(await token.balanceOf(aVest), EXPECTED_VAULT, "vesting vault pre-funded 530M");
  eq(await token.balanceOf(custodian), E(20_000_000), "airdrop custodian pre-funded 20M");
  eq(await token.balanceOf(A.computeReservoir), E(400_000_000), "compute reservoir 400M");
  eq(await token.balanceOf(A.treasury), E(50_000_000), "treasury 50M");

  // --- [2/2] vesting -----------------------------------------------------
  const vest = await new ethers.ContractFactory(V.abi, V.bin, dealer).deploy(
    await token.getAddress(), Number(TGE), schedules
  );
  await vest.waitForDeployment();
  eq(await vest.getAddress(), aVest, "[2/2] vesting address matches prediction");
  eq(await vest.count(), 5n, "vesting has 5 schedules");

  // --- stage 2: OMCAirdrop, deployed once the ledger is frozen ------------
  // single-leaf root over one of the signers, 10 entries
  const leafWallet = await s[10].getAddress();
  const root = ethers.solidityPackedKeccak256(["address", "uint256"], [leafWallet, 10]);
  const drop = await new ethers.ContractFactory(Dr.abi, Dr.bin, dealer).deploy(
    await token.getAddress(), root, A.ecoFee, A.teamFee, Number(TGE), A.owner
  );
  await drop.waitForDeployment();
  const dropAddr = await drop.getAddress();
  eq(await drop.merkleRoot(), root, "airdrop root == frozen ledger root");
  eq(await token.balanceOf(dropAddr), 0n, "airdrop contract starts empty");

  // The custodian funds the pool — the contract only ever holds what it can pay.
  const cust = new ethers.Contract(await token.getAddress(), T.abi, s[11]);
  await (await cust.transfer(dropAddr, E(20_000_000))).wait();
  eq(await token.balanceOf(dropAddr), E(20_000_000), "custodian funded the pool with 20M");

  // --- every schedule must be payable -----------------------------------
  console.log("\n=== vesting payouts (TGE) ===");
  await setTime(TGE);
  eq(await vest.unlocked(0), 0n, "dao: 0 unlocked at TGE (locked to 2037)");
  eq(await vest.unlocked(1), E(5_000_000), "institutional: 5M at TGE");
  eq(await vest.unlocked(2), E(8_000_000), "private: 8M at TGE");
  eq(await vest.unlocked(3), E(7_500_000), "ecosystem: 7.5M at TGE");
  eq(await vest.unlocked(4), 0n, "team: 0 at TGE (365d cliff)");

  for (let i = 1; i <= 3; i++) {
    const before = await token.balanceOf(schedules[i][0]);
    await vest.release(i);
    const after = await token.balanceOf(schedules[i][0]);
    eq(after - before, schedules[i][2], `schedule ${i}: release pays TGE slice`);
  }

  // Full vest: after the longest window everything except the DAO reserve must
  // be payable, which proves the vault is never over-committed.
  await setTime(TGE + 1400n * 86400n); // longest window is 180d cliff + 1095d linear
  for (let i = 1; i < 5; i++) {
    await vest.release(i);
    eq(
      await token.balanceOf(schedules[i][0]),
      schedules[i][1],
      `schedule ${i} (${schedules[i][5]}): fully released after its window`
    );
  }
  eq(
    await token.balanceOf(aVest),
    E(100_000_000),
    "vault holds exactly the DAO reserve after every other schedule is paid"
  );

  console.log("\n=== airdrop ===");
  await setTime(TGE + 60n);
  const ecoBefore = await provider.getBalance(A.ecoFee);
  const teamBefore = await provider.getBalance(A.teamFee);
  const tw = await provider.getSigner(10);
  await (drop.connect(tw)).claim(4, 10, [], { value: ethers.parseEther("0.04") });

  eq(await token.balanceOf(leafWallet), E(80), "airdrop: 4 entries = 80 OMC");
  eq(
    (await provider.getBalance(A.ecoFee)) - ecoBefore,
    ethers.parseEther("0.024"),
    "airdrop: 60% of the fee to the eco address"
  );
  eq(
    (await provider.getBalance(A.teamFee)) - teamBefore,
    ethers.parseEther("0.016"),
    "airdrop: 40% of the fee to the team address"
  );
  eq(
    (await token.balanceOf(dropAddr)),
    E(20_000_000) - E(80),
    "airdrop pool decreased by exactly the payout"
  );

  console.log(`\nRESULT: ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
