const test = require("node:test");
const assert = require("node:assert/strict");
const LarkNet = require("../web/js/net.js");

test("LarkNet.fetch retries transient network failures and adds X-Lark header on mutating /api calls", async () => {
  let calls = 0;
  let sawHeader = null;
  const res = await LarkNet.fetch("/api/intel/fix-all", {
    method: "POST",
    body: "{}",
    retryDelayMs: 10,
    fetchImpl: async (url, opts) => {
      calls++;
      sawHeader = opts.headers["X-Lark"];
      if (calls < 2) throw new TypeError("Failed to fetch");
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
  });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  assert.equal(sawHeader, "1");
});

test("LarkNet.fetch does not retry when AbortSignal aborts", async () => {
  const ac = new AbortController();
  let calls = 0;
  ac.abort();
  await assert.rejects(
    () => LarkNet.fetch("/api/intel/analyze", {
      method: "POST",
      signal: ac.signal,
      retryDelayMs: 10,
      fetchImpl: async () => {
        calls++;
        throw new TypeError("Failed to fetch");
      }
    }),
    (err) => err && err.name === "AbortError"
  );
  assert.equal(calls, 0);
});

test("LarkNet.fetch normalizes unreachable server error instead of raw Failed to fetch", async () => {
  let healthProbed = false;
  await assert.rejects(
    () => LarkNet.fetch("/api/projects", {
      retries: 1,
      retryDelayMs: 10,
      fetchImpl: async (url) => {
        if (url === "/api/health") {
          healthProbed = true;
          return { ok: false, status: 503 };
        }
        throw new TypeError("Failed to fetch");
      }
    }),
    (err) => err && err.code === "LARK_UNREACHABLE" && !/Failed to fetch/i.test(err.message)
  );
  assert.equal(healthProbed, true);
});
