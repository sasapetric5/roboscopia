const encoder = new TextEncoder();
const json = (body, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store" },
});
const sha256 = async value => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
};

export class RoboscopiaQuarantineStoreDO {
  constructor(ctx) { this.ctx = ctx; }

  ensureSchema() {
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS quarantine_events (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        event_id TEXT NOT NULL UNIQUE,
        payload_json TEXT NOT NULL,
        previous_hash TEXT NOT NULL,
        event_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);
    this.ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS recheck_outbox (
        job_id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'leased', 'delivered')),
        attempts INTEGER NOT NULL DEFAULT 0,
        lease_until INTEGER,
        created_at TEXT NOT NULL,
        delivered_at TEXT
      )
    `);
  }

  readRows() {
    return this.ctx.storage.sql.exec(
      "SELECT sequence, event_id, payload_json, previous_hash, event_hash, created_at FROM quarantine_events ORDER BY sequence ASC",
    ).toArray();
  }

  readOutbox(jobId) {
    const rows = this.ctx.storage.sql.exec(
      "SELECT job_id, payload_json, status, attempts, lease_until, created_at, delivered_at FROM recheck_outbox WHERE job_id = ?",
      jobId,
    ).toArray();
    return rows[0] || null;
  }

  async verifyRows(rows) {
    let previousHash = "GENESIS";
    let expectedSequence = 1;
    const events = [];
    for (const row of rows) {
      if (row.sequence !== expectedSequence || row.previous_hash !== previousHash) {
        return { valid: false, events: [], head: previousHash };
      }
      const material = [row.sequence, row.event_id, row.previous_hash, row.payload_json].join("\n");
      const actualHash = await sha256(material);
      if (actualHash !== row.event_hash) return { valid: false, events: [], head: previousHash };
      let payload;
      try { payload = JSON.parse(row.payload_json); } catch {
        return { valid: false, events: [], head: previousHash };
      }
      events.push({ ...payload, sequence: row.sequence, eventId: row.event_id, eventHash: row.event_hash, createdAt: row.created_at });
      previousHash = row.event_hash;
      expectedSequence += 1;
    }
    return { valid: true, events, head: previousHash };
  }

  async fetch(request) {
    if (request.method !== "POST") return json({ ok: false, code: "METHOD_NOT_ALLOWED" }, 405);
    this.ensureSchema();
    const path = new URL(request.url).pathname;
    if (path === "/events/list") {
      const verified = await this.verifyRows(this.readRows());
      if (!verified.valid) return json({ ok: false, code: "AUDIT_CHAIN_INVALID" }, 503);
      return json({ ok: true, events: verified.events, head: verified.head });
    }
    if (path === "/outbox/get") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
      if (!input || typeof input.jobId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(input.jobId)) {
        return json({ ok: false, code: "INVALID_OUTBOX_ID" }, 400);
      }
      const row = this.readOutbox(input.jobId);
      if (!row) return json({ ok: true, found: false });
      return json({ ok: true, found: true, job: {
        jobId: row.job_id, payload: JSON.parse(row.payload_json), status: row.status,
        attempts: row.attempts, leaseUntil: row.lease_until, createdAt: row.created_at,
        deliveredAt: row.delivered_at,
      }});
    }
    if (path === "/outbox/claim") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
      const now = Number.isSafeInteger(input?.now) && input.now >= 0 ? input.now : Date.now();
      const leaseMs = Number.isSafeInteger(input?.leaseMs) ? input.leaseMs : 60_000;
      if (leaseMs < 1_000 || leaseMs > 300_000) return json({ ok: false, code: "INVALID_LEASE_DURATION" }, 400);
      let claimed = null;
      this.ctx.storage.transactionSync(() => {
        const candidates = this.ctx.storage.sql.exec(
          "SELECT job_id, payload_json, status, attempts, lease_until, created_at, delivered_at FROM recheck_outbox WHERE status = 'pending' OR (status = 'leased' AND lease_until <= ?) ORDER BY created_at ASC, job_id ASC LIMIT 1",
          now,
        ).toArray();
        const row = candidates[0];
        if (!row) return;
        const attempts = row.attempts + 1;
        const leaseUntil = now + leaseMs;
        this.ctx.storage.sql.exec(
          "UPDATE recheck_outbox SET status = 'leased', attempts = ?, lease_until = ? WHERE job_id = ? AND (status = 'pending' OR (status = 'leased' AND lease_until <= ?))",
          attempts, leaseUntil, row.job_id, now,
        );
        claimed = { jobId: row.job_id, payload: JSON.parse(row.payload_json), attempts, leaseUntil };
      });
      return json({ ok: true, claimed: Boolean(claimed), job: claimed });
    }
    if (path === "/outbox/complete" || path === "/outbox/release") {
      let input;
      try { input = await request.json(); } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
      if (!input || typeof input.jobId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(input.jobId) ||
          !Number.isSafeInteger(input.attempts) || input.attempts < 1 ||
          !Number.isSafeInteger(input.leaseUntil) || input.leaseUntil < 0) {
        return json({ ok: false, code: "INVALID_LEASE_TOKEN" }, 400);
      }
      const now = Number.isSafeInteger(input.now) && input.now >= 0 ? input.now : Date.now();
      let changed = false;
      this.ctx.storage.transactionSync(() => {
        const row = this.readOutbox(input.jobId);
        if (!row || row.status !== "leased" || row.attempts !== input.attempts ||
            row.lease_until !== input.leaseUntil || row.lease_until <= now) return;
        if (path === "/outbox/complete") {
          this.ctx.storage.sql.exec(
            "UPDATE recheck_outbox SET status = 'delivered', lease_until = NULL, delivered_at = ? WHERE job_id = ? AND status = 'leased' AND attempts = ? AND lease_until = ?",
            new Date(now).toISOString(), input.jobId, input.attempts, input.leaseUntil,
          );
        } else {
          this.ctx.storage.sql.exec(
            "UPDATE recheck_outbox SET status = 'pending', lease_until = NULL WHERE job_id = ? AND status = 'leased' AND attempts = ? AND lease_until = ?",
            input.jobId, input.attempts, input.leaseUntil,
          );
        }
        changed = true;
      });
      if (!changed) return json({ ok: false, code: "STALE_OR_EXPIRED_LEASE" }, 409);
      return json({ ok: true, status: path === "/outbox/complete" ? "delivered" : "pending" });
    }
    if (path === "/owner/decision") {
      let input;
      try {
        const raw = await request.text();
        if (encoder.encode(raw).byteLength > 8_192) return json({ ok: false, code: "REQUEST_TOO_LARGE" }, 413);
        input = JSON.parse(raw);
      } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
      if (!input || typeof input !== "object" || Array.isArray(input) ||
          typeof input.eventId !== "string" || !/^owner:[A-Za-z0-9._:-]{1,160}$/.test(input.eventId) ||
          !input.payload || typeof input.payload !== "object" || Array.isArray(input.payload) ||
          input.payload.event !== "owner_quarantine_decision" ||
          typeof input.payload.decisionId !== "string" || !/^[A-Za-z0-9._:-]{1,160}$/.test(input.payload.decisionId) ||
          typeof input.enqueueRecheck !== "boolean" ||
          (input.enqueueRecheck && input.payload.action !== "request_automated_recheck")) {
        return json({ ok: false, code: "INVALID_OWNER_DECISION" }, 400);
      }
      const payloadJson = JSON.stringify(input.payload);
      const rows = this.readRows();
      const verified = await this.verifyRows(rows);
      if (!verified.valid) return json({ ok: false, code: "AUDIT_CHAIN_INVALID" }, 503);
      const existing = rows.find(row => row.event_id === input.eventId);
      if (existing) {
        if (existing.payload_json !== payloadJson) return json({ ok: false, code: "EVENT_ID_CONFLICT" }, 409);
        const outbox = input.enqueueRecheck ? this.readOutbox(input.payload.decisionId) : null;
        if (input.enqueueRecheck && !outbox) return json({ ok: false, code: "OUTBOX_INVARIANT_BROKEN" }, 503);
        return json({ ok: true, duplicate: true, auditRecorded: true,
          recheckStatus: outbox?.status || "not_requested", jobId: outbox?.job_id || null });
      }
      const sequence = rows.length + 1;
      const previousHash = verified.head;
      const eventHash = await sha256([sequence, input.eventId, previousHash, payloadJson].join("\n"));
      const createdAt = new Date().toISOString();
      const outboxPayload = JSON.stringify({
        schemaVersion: "1.0.0",
        jobType: "quarantine_candidate_recheck",
        decisionId: input.payload.decisionId,
        candidateId: input.payload.candidateId,
        requestedAt: createdAt,
      });
      let inserted = false;
      this.ctx.storage.transactionSync(() => {
        const currentRows = this.readRows();
        const currentHead = currentRows.length ? currentRows[currentRows.length - 1].event_hash : "GENESIS";
        if (currentRows.length !== rows.length || currentHead !== previousHash) return;
        this.ctx.storage.sql.exec(
          "INSERT INTO quarantine_events (sequence, event_id, payload_json, previous_hash, event_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
          sequence, input.eventId, payloadJson, previousHash, eventHash, createdAt,
        );
        if (input.enqueueRecheck) {
          this.ctx.storage.sql.exec(
            "INSERT INTO recheck_outbox (job_id, payload_json, status, attempts, lease_until, created_at, delivered_at) VALUES (?, ?, 'pending', 0, NULL, ?, NULL)",
            input.payload.decisionId, outboxPayload, createdAt,
          );
        }
        inserted = true;
      });
      if (!inserted) return json({ ok: false, code: "CONCURRENT_APPEND_RETRY" }, 409);
      return json({ ok: true, duplicate: false, auditRecorded: true,
        recheckStatus: input.enqueueRecheck ? "pending" : "not_requested",
        jobId: input.enqueueRecheck ? input.payload.decisionId : null,
        sequence, eventHash });
    }
    if (path !== "/events/append") return json({ ok: false, code: "NOT_FOUND" }, 404);
    let input;
    try {
      const raw = await request.text();
      if (encoder.encode(raw).byteLength > 65_536) return json({ ok: false, code: "REQUEST_TOO_LARGE" }, 413);
      input = JSON.parse(raw);
    } catch { return json({ ok: false, code: "INVALID_JSON" }, 400); }
    if (!input || typeof input !== "object" || Array.isArray(input) ||
        typeof input.eventId !== "string" || !/^[A-Za-z0-9:._-]{1,220}$/.test(input.eventId) ||
        !input.payload || typeof input.payload !== "object" || Array.isArray(input.payload)) {
      return json({ ok: false, code: "INVALID_EVENT" }, 400);
    }
    const payloadJson = JSON.stringify(input.payload);
    const rows = this.readRows();
    const verified = await this.verifyRows(rows);
    if (!verified.valid) return json({ ok: false, code: "AUDIT_CHAIN_INVALID" }, 503);
    const existing = rows.find(row => row.event_id === input.eventId);
    if (existing) {
      return existing.payload_json === payloadJson
        ? json({ ok: true, duplicate: true, head: verified.head })
        : json({ ok: false, code: "EVENT_ID_CONFLICT" }, 409);
    }
    const sequence = rows.length + 1;
    const previousHash = verified.head;
    const eventHash = await sha256([sequence, input.eventId, previousHash, payloadJson].join("\n"));
    let inserted = false;
    this.ctx.storage.transactionSync(() => {
      const currentRows = this.readRows();
      const currentHead = currentRows.length ? currentRows[currentRows.length - 1].event_hash : "GENESIS";
      if (currentRows.length !== rows.length || currentHead !== previousHash) return;
      this.ctx.storage.sql.exec(
        "INSERT INTO quarantine_events (sequence, event_id, payload_json, previous_hash, event_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
        sequence, input.eventId, payloadJson, previousHash, eventHash, new Date().toISOString(),
      );
      inserted = true;
    });
    if (!inserted) return json({ ok: false, code: "CONCURRENT_APPEND_RETRY" }, 409);
    return json({ ok: true, duplicate: false, sequence, eventHash });
  }
}
