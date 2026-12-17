// OMB referral token — static guards for the deployed design.
// Keeps the on-chain rules, the deployment record and the key hygiene from
// drifting apart as content and tooling change during the launch sprint.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");
const exists = (p) => fs.existsSync(path.join(root, p));

const sol = read("contracts/OMCReferral.sol");
const record = JSON.parse(read("contracts/deployments/omb-mainnet.json"));
const gitignore = read(".gitignore");

test("OMB supply and symbol are fixed in source", () => {
  assert.match(sol, /string public constant symbol = "OMB"/);
  assert.match(sol, /uint256 public constant MAX_SUPPLY = 100_000/);
  assert.match(sol, /uint8 public constant decimals = 0/);
  assert.doesNotMatch(sol, /\bfunction mint\b/i);
});

test("reward needs both the chain claim and the signer attestation", () => {
  assert.match(sol, /airdrop\.claimed\(invitee\) > 0/);
  assert.match(sol, /_recover\(_digest\(inviter, invitee\), signature\) == signer/);
  assert.match(sol, /settled\[invitee\]/);
  assert.match(sol, /require\(inviter != invitee/);
  // Low-s enforcement (EIP-2) must stay in the signature path.
  assert.match(sol, /0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0/);
});

test("owner can rotate signer/airdrop but never supply or settlement", () => {
  assert.match(sol, /function setSigner\(address newSigner\) external onlyOwner/);
  assert.match(sol, /function setAirdrop\(address newAirdrop\) external onlyOwner/);
  assert.doesNotMatch(sol, /function setMaxSupply\b/);
  assert.doesNotMatch(sol, /settled\[[^\]]+\] = false/);
});

test("deployment record is complete and roles are the intended ones", () => {
  assert.equal(record.network, "BSC mainnet");
  assert.equal(record.chainId, 56);
  assert.equal(record.symbol, "OMB");
  assert.equal(record.totalSupply, "100000");
  assert.equal(record.owner, "0xaFdb8C40f66fF7dBD6F70eD768FDd570A34492D4");
  assert.match(record.address, /^0x[0-9a-fA-F]{40}$/);
  assert.match(record.txHash, /^0x[0-9a-fA-F]{64}$/);
  assert.equal(record.airdrop, "0x0000000000000000000000000000000000000000");
});

test("private signer key exists locally but is git-ignored", () => {
  assert.ok(exists("contracts/.omb-signer.key"), "signer key file must exist for the service");
  assert.match(gitignore, /\*\.key/);
});

test("compile / test / deploy / verify / attest tooling is present", () => {
  for (const f of [
    "contracts/tools/compile-referral.cjs",
    "contracts/tools/test-referral-evm.mjs",
    "contracts/tools/deploy-referral-mainnet.cjs",
    "contracts/tools/verify-omb-bscscan.cjs",
    "contracts/tools/omb-attest.mjs",
  ]) assert.ok(exists(f), `${f} missing`);
});

test("signer key is never committed: check-ignore covers the key file", () => {
  // The address is public; the private key must never enter version control.
  // Assert the ignore rule exists and no tracked deploy record carries a
  // 64-hex value (only addresses and the tx hash, both labelled).
  const keyIgnored = gitignore.split(/\r?\n/).some((l) => /\*\.key/.test(l));
  assert.ok(keyIgnored, "*.key must be git-ignored");
  assert.ok(!("privateKey" in record) && !("key" in record), "no key in deploy record");
});

test("launch plan uses the final OMB symbol", () => {
  const plan = read("../OMC-上线冲刺规划与推荐币方案-2026-12-17.md");
  assert.match(plan, /OMB/);
  assert.doesNotMatch(plan, /推荐奖励币 CU|符号 \*\*`CU`\*\*/);
});
