"use strict";
/**
 * Resolve ethers from wherever this checkout happens to have it.
 *
 * The repo has no root package.json and no root node_modules: ethers lives in
 * db/ and website/, both git-ignored. So `require("ethers")` from
 * contracts/tools/ fails with MODULE_NOT_FOUND unless the caller exports
 * NODE_PATH first, and the Safe batch tooling has to run from a clean
 * checkout on the day the owners sign.
 *
 * This tries the plain require first, then the two places the repo actually
 * installs it. It never installs anything and never touches the network.
 *
 *   const { ethers } = require("./ethers-loader.cjs");
 */
const { createRequire } = require("node:module");
const path = require("node:path");

const HERE = __dirname;
const ROOT = path.resolve(HERE, "..", "..");

function resolveEthers() {
  const bases = [__filename, path.join(ROOT, "db", "package.json"), path.join(ROOT, "website", "package.json")];

  for (const base of bases) {
    try {
      const mod = createRequire(base)("ethers");
      /* ethers v6 exports both the named functions and an `ethers` namespace.
         The namespace is the one with parseUnits/Interface/keccak256 on it. */
      return mod.ethers || mod;
    } catch {}
  }

  throw new Error(
    "ethers not resolvable. Run `npm install` in db/ (or website/), " +
      "or set NODE_PATH to one of those node_modules directories."
  );
}

const ethers = resolveEthers();

/* The directory that holds a resolvable node_modules, for passing NODE_PATH
   to a child process that will need ethers too. */
function nodeModulesDir() {
  const bases = [__filename, path.join(ROOT, "db", "package.json"), path.join(ROOT, "website", "package.json")];

  for (const base of bases) {
    try {
      const req = createRequire(base);
      req("ethers");
      const resolved = req.resolve("ethers");
      const idx = resolved.lastIndexOf("node_modules");
      if (idx !== -1) return resolved.slice(0, idx + "node_modules".length);
    } catch {}
  }
  return null;
}

module.exports = { ethers, nodeModulesDir };
