/**
 * Tests for the Compute Grant API: validation, campaign window, duplicate
 * guard, per-IP rate limit and the public list (never leaks contact/ip).
 *
 * Runs against a real Postgres (PGlite) with every migration applied.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createDb } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const dbLib = require("../../website/api/_lib/db.js");
const migrateLib = require("../../website/api/_lib/migrate.js");
const grantLib = require("../../website/api/_lib/grant.js");
const applyHandler = require("../../website/api/grant/apply.js");
const listHandler = require("../../website/api/grant/list.js");

async function withDb() {
  const db = await createDb();
  dbLib.setPool(db);
  migrateLib.resetSchemaCache();
  return db;
}

function call(handler, req) {
  return new Promise((resolve) => {
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      end(body) { resolve({ status: this.statusCode, body: JSON.parse(body || "{}") }); },
    };
    handler({ headers: {}, socket: {}, ...req }, res);
  });
}

const VALID = {
  studio: "Northlight Studio",
  use_case: "Batch image upscaling and subtitle generation for short films",
  amount_usd: 300,
  contact: "ops@northlight.example",
  link: "https://northlight.example",
  consent: true,
};

test("validateApplication accepts a well-formed application", () => {
  const v = grantLib.validateApplication(VALID);
  assert.equal(v.ok, true);
  assert.equal(v.value.amountUsd, 300);
  assert.equal(v.value.link, "https://northlight.example");
});

test("validateApplication enforces range, required fields and contact shape", () => {
  assert.equal(grantLib.validateApplication({ ...VALID, amount_usd: 99 }).code, "BAD_AMOUNT");
  assert.equal(grantLib.validateApplication({ ...VALID, amount_usd: 501 }).code, "BAD_AMOUNT");
  assert.equal(grantLib.validateApplication({ ...VALID, amount_usd: 250.5 }).code, "BAD_AMOUNT");
  assert.equal(grantLib.validateApplication({ ...VALID, amount_usd: 100 }).ok, true);
  assert.equal(grantLib.validateApplication({ ...VALID, amount_usd: 500 }).ok, true);
  assert.equal(grantLib.validateApplication({ ...VALID, studio: "A" }).code, "BAD_STUDIO");
  assert.equal(grantLib.validateApplication({ ...VALID, use_case: "short" }).code, "BAD_USE_CASE");
  assert.equal(grantLib.validateApplication({ ...VALID, contact: "not a contact" }).code, "BAD_CONTACT");
  assert.equal(grantLib.validateApplication({ ...VALID, contact: "@studio_ok" }).ok, true);
  assert.equal(grantLib.validateApplication({ ...VALID, link: "javascript:alert(1)" }).code, "BAD_LINK");
  assert.equal(grantLib.validateApplication({ ...VALID, link: "" }).ok, true);
});

test("campaign window is three months from 2027-01-02 (UTC+8)", () => {
  const before = Date.parse("2027-01-01T23:59:59+08:00");
  const open = Date.parse("2027-01-02T00:00:00+08:00");
  const last = Date.parse("2027-04-02T23:59:59+08:00");
  const after = Date.parse("2027-04-03T00:00:00+08:00");
  assert.equal(grantLib.campaignState(before), "before");
  assert.equal(grantLib.campaignState(open), "open");
  assert.equal(grantLib.campaignState(last), "open");
  assert.equal(grantLib.campaignState(after), "closed");
});

test("submitApplication refuses outside the window without touching the table", async () => {
  const db = await withDb();
  const early = await grantLib.submitApplication(db, VALID, { now: Date.parse("2027-01-01T12:00:00+08:00") });
  assert.equal(early.code, "CAMPAIGN_NOT_OPEN");
  const late = await grantLib.submitApplication(db, VALID, { now: Date.parse("2027-04-03T00:00:00+08:00") });
  assert.equal(late.code, "CAMPAIGN_CLOSED");
  const { rows } = await db.query("select count(*)::int as n from compute_grant_applications");
  assert.equal(rows[0].n, 0);
});

test("POST /api/grant/apply requires explicit consent", async () => {
  await withDb();
  const r = await call(applyHandler, { method: "POST", body: { ...VALID, consent: false } });
  assert.equal(r.status, 400);
  assert.equal(r.body.code, "CONSENT_REQUIRED");
});

test("POST /api/grant/apply stores the row and GET /api/grant/list shows it publicly", async () => {
  await withDb();
  const r = await call(applyHandler, { method: "POST", body: VALID, headers: { "x-forwarded-for": "203.0.113.9" } });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(r.body.item.studio, "Northlight Studio");
  assert.equal(r.body.item.status, "pending");
  assert.equal(r.body.item.contact, undefined, "contact must never be returned");

  const l = await call(listHandler, { method: "GET" });
  assert.equal(l.status, 200);
  assert.equal(l.body.ok, true);
  assert.equal(l.body.state, "open");
  assert.equal(l.body.counts.total, 1);
  assert.equal(l.body.items.length, 1);
  assert.deepEqual(Object.keys(l.body.items[0]).sort(), ["amountUsd", "createdAt", "id", "status", "studio", "useCase"]);
  assert.ok(!JSON.stringify(l.body).includes("northlight.example"), "contact/link must not be public");
});

test("the same studio (case-insensitive) cannot apply twice while live", async () => {
  await withDb();
  const first = await call(applyHandler, { method: "POST", body: VALID });
  assert.equal(first.body.ok, true);
  const dup = await call(applyHandler, { method: "POST", body: { ...VALID, studio: "NORTHLIGHT STUDIO", contact: "@other" } });
  assert.equal(dup.body.ok, false);
  assert.equal(dup.body.code, "DUPLICATE");
});

test("rejected applications leave the public wall and free the studio name", async () => {
  const db = await withDb();
  const first = await call(applyHandler, { method: "POST", body: VALID });
  await db.query("update compute_grant_applications set status = 'rejected', decided_at = now() where id = $1", [first.body.item.id]);
  const l = await call(listHandler, { method: "GET" });
  assert.equal(l.body.items.length, 0);
  assert.equal(l.body.counts.total, 0);
  const again = await call(applyHandler, { method: "POST", body: VALID });
  assert.equal(again.body.ok, true);
});

test("per-IP cap stops a burst after five submissions in 24h", async () => {
  await withDb();
  const ip = { "x-forwarded-for": "198.51.100.7" };
  for (let i = 0; i < 5; i++) {
    const r = await call(applyHandler, {
      method: "POST",
      headers: ip,
      body: { ...VALID, studio: "Studio " + i },
    });
    assert.equal(r.body.ok, true, "submission " + i);
  }
  const blocked = await call(applyHandler, {
    method: "POST",
    headers: ip,
    body: { ...VALID, studio: "Studio six" },
  });
  assert.equal(blocked.body.ok, false);
  assert.equal(blocked.body.code, "RATE_LIMITED");
});

test("GET /api/grant/list includes labelled first-party samples without inflating counts", async () => {
  await withDb();
  const l = await call(listHandler, { method: "GET" });
  assert.equal(l.status, 200);
  assert.ok(l.body.samples.length >= 1);
  assert.equal(l.body.counts.total, 0, "samples must not be counted as applications");
  assert.equal(l.body.items.length, 0);
  for (const s of l.body.samples) {
    assert.equal(s.sample, true);
    assert.ok(s.useCase.length > 8 && s.useCaseZh.length > 8);
    assert.ok(s.studio.includes("first-party"));
    assert.equal(s.contact, undefined);
  }
});

test("GET /api/grant/list reports 503 rather than an empty wall without a database", async () => {
  dbLib.setPool(null);
  const l = await call(listHandler, { method: "GET" });
  assert.equal(l.status, 503);
  assert.equal(l.body.ok, false);
});
