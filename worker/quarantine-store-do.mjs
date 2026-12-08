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
  }

  readRows() {
    return this.ctx.storage.sql.exec(
      "SELECT sequence, event_id, payload_json, previous_hash, event_hash, created_at FROM quarantine_events ORDER BY sequence ASC",
    ).toArray();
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
