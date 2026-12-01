import assert from "node:assert/strict";
import test from "node:test";

// Transactional behavior model used by the local regression suite.  The real
// implementation is the K migration RPC; this deliberately exercises the
// observable contract (one conversation lock, durable pending state, release
// boundary and idempotent external message key), not migration source text.
class EchoIngressHarness {
  constructor() {
    this.rows = new Map(); this.messages = new Map(); this.releasedAt = null;
    this.takeoverCount = 0; this.lock = Promise.resolve();
  }
  async transact(fn) {
    let unlock;
    const next = new Promise((resolve) => { unlock = resolve; });
    const previous = this.lock;
    this.lock = next;
    await previous;
    try { return await fn(); } finally { unlock(); }
  }
  ingress(id, type, at, tenant = "org-a") {
    return this.transact(async () => {
      const old = this.rows.get(id);
      if (old) return { ...old, status: old.status === "pending" ? "duplicate_pending" : "duplicate_completed" };
      if (this.releasedAt !== null && at <= this.releasedAt) {
        const row = { id, type, tenant, at, status: "stale_historical" };
        this.rows.set(id, row);
        this.messages.set(id, { id, type, tenant, durable: true, historical: true });
        return row;
      }
      const row = { id, type, tenant, at, status: "pending" };
      this.rows.set(id, row); this.messages.set(id, { id, type, tenant, durable: true });
      this.takeoverCount += 1;
      return { ...row, status: "claimed" };
    });
  }
  release(at) { this.releasedAt = at; }
  fence(tenant = "org-a") { return [...this.rows.values()].some((row) => row.tenant === tenant && row.status === "pending" && (this.releasedAt === null || row.at > this.releasedAt)); }
  send(tenant = "org-a") { return this.fence(tenant) ? "blocked" : "authorized"; }
  complete(id) { const row = this.rows.get(id); if (row?.status === "pending") row.status = "completed"; }
}

test("K fences two independent workers before either can generate", async () => {
  const h = new EchoIngressHarness();
  const [a, b] = await Promise.all([
    h.ingress("echo-1", "text", 10),
    h.ingress("echo-1", "text", 10),
  ]);
  assert.deepEqual([a.status, b.status].sort(), ["claimed", "duplicate_pending"]);
  assert.equal(h.fence(), true);
});

test("K recovers an interrupted worker without a second takeover", async () => {
  const h = new EchoIngressHarness();
  assert.equal((await h.ingress("echo-2", "audio", 20)).status, "claimed");
  assert.equal((await h.ingress("echo-2", "audio", 20)).status, "duplicate_pending");
  h.complete("echo-2");
  assert.equal((await h.ingress("echo-2", "audio", 20)).status, "duplicate_completed");
});

test("K release blocks historical echoes but permits a fresh echo", async () => {
  const h = new EchoIngressHarness();
  await h.ingress("echo-3", "text", 30);
  h.release(30);
  assert.equal(h.fence(), false);
  assert.equal((await h.ingress("echo-old", "video", 30)).status, "stale_historical");
  assert.equal((await h.ingress("echo-new", "document", 31)).status, "claimed");
  assert.equal(h.messages.has("echo-old"), true);
  assert.equal(h.messages.has("echo-new"), true);
});

test("K historical persistence is durable without reactivating takeover", async () => {
  const h = new EchoIngressHarness();
  await h.ingress("echo-live", "text", 40);
  h.release(40);
  assert.equal((await h.ingress("echo-historical", "sticker", 40)).status, "stale_historical");
  assert.equal(h.messages.has("echo-historical"), true);
  assert.equal(h.takeoverCount, 1);
});

test("K send fence is tenant-scoped and does not trust a foreign echo", async () => {
  const h = new EchoIngressHarness();
  await h.ingress("echo-tenant-a", "text", 50, "org-a");
  await h.ingress("echo-tenant-b", "text", 50, "org-b");
  assert.equal(h.send("org-a"), "blocked");
  assert.equal(h.send("org-b"), "blocked");
  assert.equal(h.takeoverCount, 2);
});

test("K recognizes every supported and unsupported message type as human activity", async () => {
  const h = new EchoIngressHarness();
  for (const [index, type] of ["text", "image", "audio", "video", "document", "location", "contacts", "sticker"].entries()) {
    const row = await h.ingress(`echo-type-${index}`, type, 100 + index);
    assert.equal(row.status, "claimed");
    assert.equal(row.type, type);
  }
  assert.equal(h.fence(), true);
});
