/**
 * Compute Grant — validation, campaign window and SQL.
 *
 * The campaign runs for three months: 2027-01-02 00:00 → 2027-04-02 23:59
 * (UTC+8). Applications are free; the grant is compute credit (not cash) of
 * US$100–$500 per approved studio. Every non-rejected application is listed
 * publicly on /compute-grant with its studio, use case, amount and status.
 */

const MIN_USD = 100;
const MAX_USD = 500;

const WINDOW = {
  start: "2027-01-02T00:00:00+08:00",
  end: "2027-04-02T23:59:59+08:00",
};
const START_MS = Date.parse(WINDOW.start);
const END_MS = Date.parse(WINDOW.end);

/* Per-IP submissions per rolling 24h. Low on purpose: an honest studio sends
   one application; the cap is only there to stop scripted floods. */
const RATE_LIMIT = { perIpPerDay: 5 };

/* Statuses that are shown on the public wall. Rejected is hidden. */
const PUBLIC_STATUSES = ["pending", "approved", "granted"];

/* First-party sample entries shown at the top of the public wall to
   demonstrate the format. They are explicitly labelled as samples and are
   excluded from the application counts; they are real internal demand from
   OMC itself, which is a buyer on the network under the same fee rules. */
const SAMPLE_APPLICATIONS = [
  {
    id: -1,
    studio: "Omniverse Compute (first-party)",
    useCase: "First-party inference demand: 4x batch image upscaling and agent evaluation jobs, settled under the same 3% protocol fee with no subsidy.",
    useCaseZh: "第一方推理需求：4× 批量图像超分与智能体评测任务，按同等 3% 协议费规则结算，不享受补贴。",
    amountUsd: 200,
    status: "approved",
    createdAt: "2027-01-02T00:00:00.000Z",
    sample: true,
  },
  {
    id: -2,
    studio: "OMC AI Tools (first-party)",
    useCase: "First-party test workloads: community node benchmarking and Blender batch render checks before provider rewards open.",
    useCaseZh: "第一方测试负载：社区节点基准测试与 Blender 批量渲染校验，用于提供方奖励开放前的验证。",
    amountUsd: 150,
    status: "pending",
    createdAt: "2027-01-02T00:00:00.000Z",
    sample: true,
  },
];

function clean(s) {
  return String(s == null ? "" : s).replace(/\s+/g, " ").trim();
}

function campaignState(now = Date.now()) {
  if (now < START_MS) return "before";
  if (now > END_MS) return "closed";
  return "open";
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const HANDLE_RE = /^@[A-Za-z0-9_]{1,15}$/;

function validateApplication(input) {
  const src = input && typeof input === "object" ? input : {};

  const studio = clean(src.studio);
  if (studio.length < 2 || studio.length > 80) {
    return { ok: false, code: "BAD_STUDIO", field: "studio" };
  }

  const useCase = clean(src.use_case !== undefined ? src.use_case : src.useCase);
  if (useCase.length < 8 || useCase.length > 400) {
    return { ok: false, code: "BAD_USE_CASE", field: "use_case" };
  }

  const rawAmount = src.amount_usd !== undefined ? src.amount_usd : src.amountUsd;
  const amountUsd = typeof rawAmount === "string" && rawAmount.trim() !== "" ? Number(rawAmount) : rawAmount;
  if (!Number.isInteger(amountUsd) || amountUsd < MIN_USD || amountUsd > MAX_USD) {
    return { ok: false, code: "BAD_AMOUNT", field: "amount_usd" };
  }

  const contact = clean(src.contact);
  if (!EMAIL_RE.test(contact) && !HANDLE_RE.test(contact)) {
    return { ok: false, code: "BAD_CONTACT", field: "contact" };
  }

  let link = null;
  const rawLink = clean(src.link);
  if (rawLink) {
    if (rawLink.length > 200 || !/^https?:\/\/[^\s]+$/i.test(rawLink)) {
      return { ok: false, code: "BAD_LINK", field: "link" };
    }
    link = rawLink;
  }

  return { ok: true, value: { studio, useCase, amountUsd, contact, link } };
}

function publicRow(row) {
  return {
    id: Number(row.id),
    studio: row.studio,
    useCase: row.use_case,
    amountUsd: Number(row.amount_usd),
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/* Validate + store one application. Returns { ok: true, item } or
   { ok: false, code }. `now` is injectable so the campaign window can be
   tested without touching the clock. */
async function submitApplication(pool, input, { ipHash = null, now = Date.now() } = {}) {
  const state = campaignState(now);
  if (state === "before") return { ok: false, code: "CAMPAIGN_NOT_OPEN" };
  if (state === "closed") return { ok: false, code: "CAMPAIGN_CLOSED" };

  const v = validateApplication(input);
  if (!v.ok) return v;
  const a = v.value;

  /* One client for the rate-limit read and the insert. */
  const client = typeof pool.connect === "function" ? await pool.connect() : pool;
  try {
    if (ipHash) {
      const { rows } = await client.query(
        `select count(*)::int as n
           from compute_grant_applications
          where ip_hash = $1
            and created_at > now() - interval '24 hours'`,
        [ipHash]
      );
      if (rows[0] && rows[0].n >= RATE_LIMIT.perIpPerDay) {
        return { ok: false, code: "RATE_LIMITED" };
      }
    }

    let inserted;
    try {
      const { rows } = await client.query(
        `insert into compute_grant_applications (studio, use_case, amount_usd, contact, link, ip_hash)
         values ($1, $2, $3, $4, $5, $6)
         returning id, studio, use_case, amount_usd, status, created_at`,
        [a.studio, a.useCase, a.amountUsd, a.contact, a.link, ipHash]
      );
      inserted = rows[0];
    } catch (err) {
      if (err && err.code === "23505") return { ok: false, code: "DUPLICATE" };
      throw err;
    }
    return { ok: true, item: publicRow(inserted) };
  } finally {
    if (client && client !== pool && typeof client.release === "function") client.release();
  }
}

async function listApplications(pool, { limit = 100 } = {}) {
  const cap = Math.max(1, Math.min(200, Number(limit) || 100));
  const { rows } = await pool.query(
    `select id, studio, use_case, amount_usd, status, created_at
       from compute_grant_applications
      where status = any($1::text[])
      order by created_at desc, id desc
      limit $2`,
    [PUBLIC_STATUSES, cap]
  );
  const counts = { pending: 0, approved: 0, granted: 0 };
  const c = await pool.query(
    `select status, count(*)::int as n
       from compute_grant_applications
      where status = any($1::text[])
      group by status`,
    [PUBLIC_STATUSES]
  );
  for (const r of c.rows) counts[r.status] = r.n;
  return {
    items: rows.map(publicRow),
    counts: { ...counts, total: counts.pending + counts.approved + counts.granted },
  };
}

module.exports = {
  MIN_USD,
  MAX_USD,
  WINDOW,
  START_MS,
  END_MS,
  RATE_LIMIT,
  PUBLIC_STATUSES,
  SAMPLE_APPLICATIONS,
  campaignState,
  validateApplication,
  submitApplication,
  listApplications,
};
