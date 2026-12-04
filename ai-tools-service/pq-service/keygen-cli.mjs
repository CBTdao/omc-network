#!/usr/bin/env node
/**
 * Generate the off-chain ML-DSA key pair used by the p1-service receipt chain.
 *
 *   node ai-tools-service/pq-service/keygen-cli.mjs ML-DSA-65 ~/.omc-pq-key.env
 *
 * The secret key is written to a 0600 file and is NEVER printed to stdout.
 * Add that file to your shell environment (source it) before starting a node
 * worker. Do not commit it, do not paste it into chat.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { pqModule } from "./receipt.mjs";

const scheme = process.argv[2] && process.argv[2].startsWith("ML-DSA")
  ? process.argv[2]
  : "ML-DSA-65";
const dest = process.argv[2] && !process.argv[2].startsWith("ML-DSA")
  ? process.argv[2]
  : process.argv[3];

if (!dest) {
  console.error("usage: node keygen-cli.mjs [ML-DSA-44|65|87] <output-file>");
  process.exit(1);
}

const pq = await pqModule();
if (!pq.SCHEMES[scheme]) {
  console.error("unknown scheme: " + scheme);
  process.exit(1);
}
const keys = pq.keygen(scheme);
const secret = Buffer.from(keys.secretKey).toString("base64url");
const publicKey = Buffer.from(keys.publicKey).toString("base64url");
const file = path.resolve(dest.replace(/^~/, os.homedir()));
fs.writeFileSync(file,
  "# OMC off-chain ML-DSA key — keep private, never commit\n" +
  "OMC_PQ_SCHEME=" + scheme + "\n" +
  "OMC_PQ_SECRET_KEY=" + secret + "\n" +
  "OMC_PQ_PUBLIC_KEY=" + publicKey + "\n",
  { mode: 0o600 });
console.log("wrote " + file + " (mode 0600) — secret key not printed");
