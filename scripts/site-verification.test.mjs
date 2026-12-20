/**
 * Search-engine site verification files are the kind of file a later cleanup
 * pass deletes as junk. Deleting them does not break the site — it silently
 * drops every page out of the index that the ownership proof covers, and the
 * failure is invisible until traffic stops. So the files are asserted here.
 *
 * Bing is not a nice-to-have for this project: ChatGPT search and Copilot both
 * answer from the Bing index, which is the whole point of the airdrop feed and
 * the announcement page. Google has its own file; Bing has an XML file plus a
 * meta tag, and both are kept deliberately — one bad merge should not be able
 * to take the property offline.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = (p = "") => join(root, "website", p);

const BING_FILE = site("BingSiteAuth.xml");
const BING_TOKEN = "5335DB876B2315C0358C088A62BF3596";

test("BingSiteAuth.xml exists at the deploy root", () => {
  assert.ok(existsSync(BING_FILE), "website/BingSiteAuth.xml is missing — Bing ownership proof is gone");
});

test("BingSiteAuth.xml is well-formed and carries the token", () => {
  const xml = readFileSync(BING_FILE, "utf8");
  assert.match(xml, /^<\?xml version="1\.0"\?>/, "must open with an XML declaration");
  assert.match(xml, /<users>[\s\S]*<\/users>/, "must have a <users> element");

  const tokens = [...xml.matchAll(/<user>\s*([^<]*?)\s*<\/user>/g)].map((m) => m[1]);
  assert.equal(tokens.length, 1, `expected exactly one <user>, found ${tokens.length}`);
  assert.equal(tokens[0], BING_TOKEN);
  assert.match(tokens[0], /^[0-9A-F]{32}$/, "Bing tokens are 32 uppercase hex characters");
});

test("the homepage carries the same token as a meta tag", () => {
  const html = readFileSync(site("index.html"), "utf8");
  const metas = [...html.matchAll(/<meta\s+name="msvalidate\.01"\s+content="([^"]*)"/g)];
  assert.equal(metas.length, 1, `expected one msvalidate.01 meta, found ${metas.length}`);
  assert.equal(metas[0][1], BING_TOKEN, "meta token must equal the XML token — one token, two proofs");
});

test("the Chinese mirror carries it too", () => {
  // /zh is a generated tree. If build_zh.py ever starts pruning head elements,
  // the English page keeps its meta and the mirror silently loses it. The
  // property is verified on the domain, so this is about the mirror not being
  // a second-class page rather than about verification passing.
  const zh = readFileSync(site("zh/index.html"), "utf8");
  assert.match(zh, new RegExp(`<meta name="msvalidate\\.01" content="${BING_TOKEN}"`),
    "zh/index.html lost the verification meta — rerun website/tools/build_zh.py");
});

const BAIDU_TOKEN = "codeva-kss2G6Hc7q";

test("the homepage carries the Baidu Search Resource Platform meta", () => {
  const html = readFileSync(site("index.html"), "utf8");
  const metas = [...html.matchAll(/<meta\s+name="baidu-site-verification"\s+content="([^"]*)"/g)];
  assert.equal(metas.length, 1, `expected one baidu-site-verification meta, found ${metas.length}`);
  assert.equal(metas[0][1], BAIDU_TOKEN);
});

test("the Chinese mirror carries the Baidu meta too", () => {
  // /zh is the page Baidu should rank for Chinese queries; losing the tag there
  // still verifies the property but shows the mirror is a second-class citizen.
  const zh = readFileSync(site("zh/index.html"), "utf8");
  assert.match(zh, new RegExp(`<meta name="baidu-site-verification" content="${BAIDU_TOKEN}"`),
    "zh/index.html lost the Baidu verification meta");
});

const SOGOU_TOKEN = "1LTDHVwf8m";

test("the homepage carries the Sogou Webmaster Platform meta", () => {
  const html = readFileSync(site("index.html"), "utf8");
  const metas = [...html.matchAll(/<meta\s+name="sogou_site_verification"\s+content="([^"]*)"/g)];
  assert.equal(metas.length, 1, `expected one sogou_site_verification meta, found ${metas.length}`);
  assert.equal(metas[0][1], SOGOU_TOKEN);
});

test("the Chinese mirror carries the Sogou meta too", () => {
  // Sogou's index also backs WeChat Search (搜一搜) web results, so the Chinese
  // mirror is the page that matters most here.
  const zh = readFileSync(site("zh/index.html"), "utf8");
  assert.match(zh, new RegExp(`<meta name="sogou_site_verification" content="${SOGOU_TOKEN}"`),
    "zh/index.html lost the Sogou verification meta");
});

test("the game subdomain can be verified with the same token", () => {
  // game.omc.network is a separate deployment served from website/game/, so the
  // root file does not cover it. Copying the same token there means the subdomain
  // verifies without a second round trip to Bing, and without a different token
  // to keep track of. The Google file was already duplicated the same way.
  const file = site("game/BingSiteAuth.xml");
  assert.ok(existsSync(file), "website/game/BingSiteAuth.xml is missing");
  const token = readFileSync(file, "utf8").match(/<user>\s*([^<]*?)\s*<\/user>/)[1];
  assert.equal(token, BING_TOKEN, "subdomain must use the same token as the main domain");

  const html = readFileSync(site("game/index.html"), "utf8");
  assert.match(html, new RegExp(`<meta name="msvalidate\\.01" content="${BING_TOKEN}"`),
    "game/index.html lost the verification meta");
});

test("an IndexNow key is published for both hosts", () => {
  // IndexNow proves ownership by hosting <key>.txt, so the file is the
  // credential. It has to exist on the apex and on the game subdomain, because
  // the protocol fetches keyLocation from the host that owns the URLs.
  const marker = /^indexnow-[A-Za-z0-9-]{8,128}\.txt$/;
  const apex = readdirSync(site()).filter((f) => marker.test(f));
  assert.equal(apex.length, 1, `expected one website/indexnow-*.txt, found ${apex.length}`);

  const key = apex[0].replace(/\.txt$/, "");
  assert.equal(readFileSync(site(apex[0]), "utf8").trim(), key, "the key file must contain its own name");

  const sub = readdirSync(site("game")).filter((f) => marker.test(f));
  assert.equal(sub.length, 1, `expected one website/game/indexnow-*.txt, found ${sub.length}`);
  assert.equal(sub[0], apex[0], "the subdomain must use the same key file name");
  assert.equal(readFileSync(site(`game/${sub[0]}`), "utf8").trim(), key);
});

test("the Google verification file is still in place", () => {
  // Same failure mode, different engine. The name is opaque on purpose: it is
  // the token. It looked like a stray file before this test existed.
  const google = site("af9cdf6dcec04a06bd3b112de8a4e69c.txt");
  assert.ok(existsSync(google), "Google Search Console verification file was deleted");
  assert.match(readFileSync(google, "utf8").trim(), /^[a-f0-9]{32}$/);
});

test("no placeholder survived into the deployed files", () => {
  const all = [readFileSync(BING_FILE, "utf8"), readFileSync(site("index.html"), "utf8")].join("\n");
  assert.doesNotMatch(all, /YOUR_TOKEN|XXXX+|TODO|placeholder/i,
    "a verification placeholder would verify nothing while looking configured");
});
